-- 002_project_revision_reliability.sql
-- Phase 2: Immutable revision history, optimistic concurrency control, idempotent retries,
-- truthful project status/score metadata, and base-revision-bound Pascal 3D scenes.

ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS head_version INT NOT NULL DEFAULT 0;

ALTER TABLE project_versions
    ADD COLUMN IF NOT EXISTS base_version_number INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS canonical_hash TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

ALTER TABLE project_versions
    DROP CONSTRAINT IF EXISTS project_versions_source_check;

ALTER TABLE project_versions
    ADD CONSTRAINT project_versions_source_check CHECK (
        source IN (
            'manual',
            '2d_edit',
            '3d_edit',
            '3d_autosave',
            'undo',
            'structural',
            'parametric',
            'ai_generation',
            'ai_edit',
            'repair',
            'import',
            'legacy_migration'
        )
    );

CREATE UNIQUE INDEX IF NOT EXISTS uq_project_versions_idempotency
    ON project_versions(project_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

ALTER TABLE pascal_scenes
    ADD COLUMN IF NOT EXISTS base_revision INT NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS canonical_hash TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS scene_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS last_modified_by TEXT;

CREATE TABLE IF NOT EXISTS pascal_scene_revisions (
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    base_revision INT NOT NULL,
    canonical_hash TEXT NOT NULL DEFAULT '',
    scene_json JSONB NOT NULL,
    scene_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_modified_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, base_revision)
);

ALTER TABLE pascal_scene_revisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_bypass_pascal_scene_revisions" ON pascal_scene_revisions;
CREATE POLICY "service_role_bypass_pascal_scene_revisions"
    ON pascal_scene_revisions FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "owner_select_pascal_scene_revisions" ON pascal_scene_revisions;
CREATE POLICY "owner_select_pascal_scene_revisions"
    ON pascal_scene_revisions FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scene_revisions.project_id AND projects.owner_id = auth.uid()));

DROP POLICY IF EXISTS "owner_insert_pascal_scene_revisions" ON pascal_scene_revisions;
CREATE POLICY "owner_insert_pascal_scene_revisions"
    ON pascal_scene_revisions FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scene_revisions.project_id AND projects.owner_id = auth.uid()));

DROP POLICY IF EXISTS "owner_update_pascal_scene_revisions" ON pascal_scene_revisions;
CREATE POLICY "owner_update_pascal_scene_revisions"
    ON pascal_scene_revisions FOR UPDATE TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scene_revisions.project_id AND projects.owner_id = auth.uid()));

CREATE OR REPLACE FUNCTION commit_project_revision(
    p_project_id UUID,
    p_owner_id UUID,
    p_name TEXT,
    p_expected_base_version INT,
    p_canonical_building JSONB,
    p_canonical_hash TEXT,
    p_source TEXT DEFAULT 'manual',
    p_archlang_dsl TEXT DEFAULT NULL,
    p_locked_room_ids TEXT[] DEFAULT '{}'::TEXT[],
    p_idempotency_key TEXT DEFAULT NULL,
    p_scene_json JSONB DEFAULT NULL,
    p_scene_warnings JSONB DEFAULT '[]'::JSONB,
    p_scene_settings JSONB DEFAULT '{}'::JSONB,
    p_last_modified_by TEXT DEFAULT NULL,
    p_project_status TEXT DEFAULT 'CONCEPT'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_existing RECORD;
    v_head INT;
    v_next_version INT;
    v_version_id UUID;
    v_stamped_building JSONB;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    -- Idempotent replay check before mutating state
    IF p_idempotency_key IS NOT NULL THEN
        SELECT version_number, base_version_number, canonical_hash, canonical_building
          INTO v_existing
          FROM project_versions
         WHERE project_id = p_project_id
           AND idempotency_key = p_idempotency_key
         LIMIT 1;
        IF FOUND THEN
            RETURN jsonb_build_object(
                'status', 'idempotent_replay',
                'versionNumber', v_existing.version_number,
                'baseVersionNumber', v_existing.base_version_number,
                'canonicalHash', v_existing.canonical_hash,
                'building', v_existing.canonical_building,
                'savedAt', v_now
            );
        END IF;
    END IF;

    -- Ensure project row exists when creating baseline (expected_base_version = 0 or NULL)
    INSERT INTO projects (id, owner_id, name, status, head_version)
    VALUES (
        p_project_id,
        COALESCE(p_owner_id, '00000000-0000-0000-0000-000000000000'::UUID),
        COALESCE(NULLIF(p_name, ''), 'Untitled Project'),
        'ready',
        0
    )
    ON CONFLICT (id) DO NOTHING;

    -- Lock project row for atomic head comparison
    SELECT head_version INTO v_head
      FROM projects
     WHERE id = p_project_id
       FOR UPDATE;

    IF v_head IS NULL THEN
        v_head := 0;
    END IF;

    IF p_expected_base_version IS NOT NULL AND v_head <> p_expected_base_version THEN
        SELECT version_number, canonical_hash, canonical_building
          INTO v_existing
          FROM project_versions
         WHERE project_id = p_project_id
         ORDER BY version_number DESC
         LIMIT 1;

        RETURN jsonb_build_object(
            'status', 'conflict',
            'currentRevision', v_head,
            'currentHash', COALESCE(v_existing.canonical_hash, ''),
            'currentBuilding', v_existing.canonical_building
        );
    END IF;

    v_next_version := v_head + 1;
    v_stamped_building := jsonb_set(
        jsonb_set(p_canonical_building, '{version}', to_jsonb(v_next_version), true),
        '{updatedAt}',
        to_jsonb(to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        true
    );

    INSERT INTO project_versions (
        project_id,
        version_number,
        base_version_number,
        canonical_building,
        canonical_hash,
        archlang_dsl,
        locked_room_ids,
        source,
        idempotency_key
    ) VALUES (
        p_project_id,
        v_next_version,
        v_head,
        v_stamped_building,
        p_canonical_hash,
        p_archlang_dsl,
        COALESCE(p_locked_room_ids, '{}'::TEXT[]),
        COALESCE(p_source, 'manual'),
        p_idempotency_key
    )
    RETURNING id INTO v_version_id;

    IF p_scene_json IS NOT NULL THEN
        INSERT INTO pascal_scenes (
            project_id,
            version_number,
            base_revision,
            canonical_hash,
            scene_json,
            warnings,
            scene_settings,
            last_modified_by,
            updated_at
        ) VALUES (
            p_project_id,
            v_next_version,
            v_next_version,
            p_canonical_hash,
            p_scene_json,
            COALESCE(p_scene_warnings, '[]'::JSONB),
            COALESCE(p_scene_settings, '{}'::JSONB),
            p_last_modified_by,
            v_now
        )
        ON CONFLICT (project_id) DO UPDATE SET
            version_number = EXCLUDED.version_number,
            base_revision = EXCLUDED.base_revision,
            canonical_hash = EXCLUDED.canonical_hash,
            scene_json = EXCLUDED.scene_json,
            warnings = EXCLUDED.warnings,
            scene_settings = EXCLUDED.scene_settings,
            last_modified_by = EXCLUDED.last_modified_by,
            updated_at = EXCLUDED.updated_at;

        INSERT INTO pascal_scene_revisions (
            project_id,
            base_revision,
            canonical_hash,
            scene_json,
            scene_settings,
            warnings,
            last_modified_by,
            updated_at
        ) VALUES (
            p_project_id,
            v_next_version,
            p_canonical_hash,
            p_scene_json,
            COALESCE(p_scene_settings, '{}'::JSONB),
            COALESCE(p_scene_warnings, '[]'::JSONB),
            p_last_modified_by,
            v_now
        )
        ON CONFLICT (project_id, base_revision) DO UPDATE SET
            canonical_hash = EXCLUDED.canonical_hash,
            scene_json = EXCLUDED.scene_json,
            scene_settings = EXCLUDED.scene_settings,
            warnings = EXCLUDED.warnings,
            last_modified_by = EXCLUDED.last_modified_by,
            updated_at = EXCLUDED.updated_at;
    END IF;

    UPDATE projects
       SET name = COALESCE(NULLIF(p_name, ''), name),
           head_version = v_next_version,
           active_version_id = v_version_id,
           metadata = jsonb_set(
               COALESCE(metadata, '{}'::JSONB),
               '{projectStatus}',
               to_jsonb(COALESCE(p_project_status, 'CONCEPT')),
               true
           ),
           updated_at = v_now
     WHERE id = p_project_id;

    RETURN jsonb_build_object(
        'status', 'committed',
        'versionNumber', v_next_version,
        'baseVersionNumber', v_head,
        'canonicalHash', p_canonical_hash,
        'building', v_stamped_building,
        'savedAt', v_now
    );
END;
$$;

CREATE OR REPLACE FUNCTION save_pascal_scene_settings(
    p_project_id UUID,
    p_expected_base_revision INT,
    p_scene_json JSONB,
    p_scene_settings JSONB DEFAULT '{}'::JSONB,
    p_warnings JSONB DEFAULT '[]'::JSONB,
    p_last_modified_by TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_head INT;
    v_hash TEXT := '';
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SELECT head_version INTO v_head
      FROM projects
     WHERE id = p_project_id
       FOR UPDATE;

    IF NOT FOUND OR v_head <= 0 THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    IF p_expected_base_revision IS NOT NULL AND v_head <> p_expected_base_revision THEN
        RETURN jsonb_build_object(
            'status', 'conflict',
            'currentRevision', v_head
        );
    END IF;

    SELECT canonical_hash INTO v_hash
      FROM project_versions
     WHERE project_id = p_project_id
       AND version_number = v_head
     LIMIT 1;

    INSERT INTO pascal_scenes (
        project_id,
        version_number,
        base_revision,
        canonical_hash,
        scene_json,
        warnings,
        scene_settings,
        last_modified_by,
        updated_at
    ) VALUES (
        p_project_id,
        v_head,
        v_head,
        COALESCE(v_hash, ''),
        p_scene_json,
        COALESCE(p_warnings, '[]'::JSONB),
        COALESCE(p_scene_settings, '{}'::JSONB),
        p_last_modified_by,
        v_now
    )
    ON CONFLICT (project_id) DO UPDATE SET
        base_revision = EXCLUDED.base_revision,
        canonical_hash = EXCLUDED.canonical_hash,
        scene_json = EXCLUDED.scene_json,
        warnings = EXCLUDED.warnings,
        scene_settings = EXCLUDED.scene_settings,
        last_modified_by = EXCLUDED.last_modified_by,
        updated_at = EXCLUDED.updated_at;

    INSERT INTO pascal_scene_revisions (
        project_id,
        base_revision,
        canonical_hash,
        scene_json,
        scene_settings,
        warnings,
        last_modified_by,
        updated_at
    ) VALUES (
        p_project_id,
        v_head,
        COALESCE(v_hash, ''),
        p_scene_json,
        COALESCE(p_scene_settings, '{}'::JSONB),
        COALESCE(p_warnings, '[]'::JSONB),
        p_last_modified_by,
        v_now
    )
    ON CONFLICT (project_id, base_revision) DO UPDATE SET
        scene_json = EXCLUDED.scene_json,
        scene_settings = EXCLUDED.scene_settings,
        warnings = EXCLUDED.warnings,
        last_modified_by = EXCLUDED.last_modified_by,
        updated_at = EXCLUDED.updated_at;

    RETURN jsonb_build_object(
        'status', 'saved',
        'baseRevision', v_head,
        'canonicalHash', COALESCE(v_hash, ''),
        'savedAt', v_now
    );
END;
$$;

-- These legacy overloads are server-only until 003 installs the owner-checked replacements.
REVOKE ALL ON FUNCTION commit_project_revision(
    UUID, UUID, TEXT, INT, JSONB, TEXT, TEXT, TEXT, TEXT[], TEXT, JSONB, JSONB, JSONB, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION save_pascal_scene_settings(UUID, INT, JSONB, JSONB, JSONB, TEXT)
    FROM PUBLIC, anon, authenticated;
