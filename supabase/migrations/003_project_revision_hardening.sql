-- 003_project_revision_hardening.sql
-- Phase 2 hardening: TEXT project IDs (supports proj_... and UUIDs), geometry_hash idempotency guard,
-- widened revision source CHECK constraint, head/history backfill + audit helper,
-- hardened SECURITY DEFINER functions (search_path, REVOKE/GRANT, owner auth),
-- transaction-safe FOR UPDATE + advisory lock serialization, and verbatim stamped canonical_building.

-- 1. Temporarily drop RLS policies referencing projects.id or *.project_id before altering column types
DROP POLICY IF EXISTS "owner_select_projects" ON projects;
DROP POLICY IF EXISTS "owner_insert_projects" ON projects;
DROP POLICY IF EXISTS "owner_update_projects" ON projects;
DROP POLICY IF EXISTS "owner_delete_projects" ON projects;

DROP POLICY IF EXISTS "owner_select_project_versions" ON project_versions;
DROP POLICY IF EXISTS "owner_insert_project_versions" ON project_versions;
DROP POLICY IF EXISTS "owner_update_project_versions" ON project_versions;
DROP POLICY IF EXISTS "owner_delete_project_versions" ON project_versions;

DROP POLICY IF EXISTS "owner_select_pascal_scenes" ON pascal_scenes;
DROP POLICY IF EXISTS "owner_insert_pascal_scenes" ON pascal_scenes;
DROP POLICY IF EXISTS "owner_update_pascal_scenes" ON pascal_scenes;
DROP POLICY IF EXISTS "owner_delete_pascal_scenes" ON pascal_scenes;

DROP POLICY IF EXISTS "owner_select_pascal_scene_revisions" ON pascal_scene_revisions;
DROP POLICY IF EXISTS "owner_insert_pascal_scene_revisions" ON pascal_scene_revisions;
DROP POLICY IF EXISTS "owner_update_pascal_scene_revisions" ON pascal_scene_revisions;

DROP POLICY IF EXISTS "owner_select_artifacts" ON artifacts;
DROP POLICY IF EXISTS "owner_delete_artifacts" ON artifacts;

DROP POLICY IF EXISTS "owner_select_export_jobs" ON export_jobs;
DROP POLICY IF EXISTS "owner_insert_export_jobs" ON export_jobs;

-- 2. Drop referencing foreign keys onto projects(id), widen projects.id & *.project_id from UUID to TEXT,
--    and recreate the foreign keys with ON DELETE CASCADE
DO $$
DECLARE
    fk_rec RECORD;
BEGIN
    FOR fk_rec IN
        SELECT conrelid::regclass::text AS table_name, conname
        FROM pg_constraint
        WHERE contype = 'f'
          AND confrelid = 'projects'::regclass
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', fk_rec.table_name, fk_rec.conname);
    END LOOP;
END $$;

ALTER TABLE projects
    ALTER COLUMN id DROP DEFAULT;
ALTER TABLE projects
    ALTER COLUMN id TYPE TEXT USING id::TEXT;
ALTER TABLE projects
    ALTER COLUMN id SET DEFAULT (gen_random_uuid()::TEXT);

ALTER TABLE project_versions
    ALTER COLUMN project_id TYPE TEXT USING project_id::TEXT;
ALTER TABLE pascal_scenes
    ALTER COLUMN project_id TYPE TEXT USING project_id::TEXT;
ALTER TABLE pascal_scene_revisions
    ALTER COLUMN project_id TYPE TEXT USING project_id::TEXT;
ALTER TABLE artifacts
    ALTER COLUMN project_id TYPE TEXT USING project_id::TEXT;
ALTER TABLE export_jobs
    ALTER COLUMN project_id TYPE TEXT USING project_id::TEXT;

ALTER TABLE project_versions
    ADD CONSTRAINT fk_project_versions_project
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;

ALTER TABLE pascal_scenes
    ADD CONSTRAINT fk_pascal_scenes_project
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;

ALTER TABLE pascal_scene_revisions
    ADD CONSTRAINT fk_pascal_scene_revisions_project
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;

ALTER TABLE artifacts
    ADD CONSTRAINT fk_artifacts_project
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;

ALTER TABLE export_jobs
    ADD CONSTRAINT fk_export_jobs_project
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;

-- 3. Restore RLS policies after TEXT migration
CREATE POLICY "owner_select_projects" ON projects FOR SELECT TO authenticated
    USING (auth.uid() = owner_id);
CREATE POLICY "owner_insert_projects" ON projects FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = owner_id);
CREATE POLICY "owner_update_projects" ON projects FOR UPDATE TO authenticated
    USING (auth.uid() = owner_id)
    WITH CHECK (auth.uid() = owner_id);
CREATE POLICY "owner_delete_projects" ON projects FOR DELETE TO authenticated
    USING (auth.uid() = owner_id);

CREATE POLICY "owner_select_project_versions" ON project_versions FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = project_versions.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_insert_project_versions" ON project_versions FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM projects WHERE projects.id = project_versions.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_update_project_versions" ON project_versions FOR UPDATE TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = project_versions.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_delete_project_versions" ON project_versions FOR DELETE TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = project_versions.project_id AND projects.owner_id = auth.uid()));

CREATE POLICY "owner_select_pascal_scenes" ON pascal_scenes FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scenes.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_insert_pascal_scenes" ON pascal_scenes FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scenes.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_update_pascal_scenes" ON pascal_scenes FOR UPDATE TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scenes.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_delete_pascal_scenes" ON pascal_scenes FOR DELETE TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scenes.project_id AND projects.owner_id = auth.uid()));

CREATE POLICY "owner_select_pascal_scene_revisions" ON pascal_scene_revisions FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scene_revisions.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_insert_pascal_scene_revisions" ON pascal_scene_revisions FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scene_revisions.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_update_pascal_scene_revisions" ON pascal_scene_revisions FOR UPDATE TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = pascal_scene_revisions.project_id AND projects.owner_id = auth.uid()));

CREATE POLICY "owner_select_artifacts" ON artifacts FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = artifacts.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_delete_artifacts" ON artifacts FOR DELETE TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = artifacts.project_id AND projects.owner_id = auth.uid()));

CREATE POLICY "owner_select_export_jobs" ON export_jobs FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM projects WHERE projects.id = export_jobs.project_id AND projects.owner_id = auth.uid()));
CREATE POLICY "owner_insert_export_jobs" ON export_jobs FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM projects WHERE projects.id = export_jobs.project_id AND projects.owner_id = auth.uid()));

-- 4. Add geometry_hash and widen revision source CHECK constraint to match backend ALLOWED_REVISION_SOURCES
ALTER TABLE project_versions
    ADD COLUMN IF NOT EXISTS geometry_hash TEXT NOT NULL DEFAULT '';

ALTER TABLE pascal_scene_revisions
    ADD COLUMN IF NOT EXISTS geometry_hash TEXT NOT NULL DEFAULT '';

ALTER TABLE project_versions
    DROP CONSTRAINT IF EXISTS project_versions_source_check;

ALTER TABLE project_versions
    ADD CONSTRAINT project_versions_source_check CHECK (
        source IN (
            'manual',
            'manual_save',
            '2d_edit',
            '3d_edit',
            '3d_autosave',
            'undo',
            'parametric',
            'parametric_edit',
            'parametric_undo',
            'auto_solve_structure',
            'structural',
            'floor_optimizer',
            'interior_optimize',
            'ai_generation',
            'generation',
            'ai_edit',
            'cad_flush',
            'conflict_reapply',
            'refresh',
            'repair',
            'import',
            'seed',
            'peer_edit',
            'legacy_migration'
        )
    );

-- 5. Safe backfill of existing head_version and active_version_id without discarding any rows
UPDATE projects p
SET
    head_version = sub.max_version,
    active_version_id = COALESCE(p.active_version_id, sub.latest_version_id)
FROM (
    SELECT
        pv.project_id,
        MAX(pv.version_number) AS max_version,
        (
            SELECT pv2.id
            FROM project_versions pv2
            WHERE pv2.project_id = pv.project_id
            ORDER BY pv2.version_number DESC
            LIMIT 1
        ) AS latest_version_id
    FROM project_versions pv
    GROUP BY pv.project_id
) sub
WHERE p.id = sub.project_id
  AND (p.head_version IS DISTINCT FROM sub.max_version OR p.active_version_id IS NULL);

-- 6. Read-only audit helper to detect any head/version/hash inconsistencies across existing projects
CREATE OR REPLACE FUNCTION audit_project_revision_history()
RETURNS TABLE (
    project_id TEXT,
    issue TEXT,
    head_version INT,
    max_version INT
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH version_stats AS (
        SELECT
            pv.project_id,
            COALESCE(MAX(pv.version_number), 0) AS max_version,
            COUNT(*) AS version_count
        FROM project_versions pv
        GROUP BY pv.project_id
    )
    SELECT
        p.id AS project_id,
        'head_version_mismatch' AS issue,
        p.head_version,
        COALESCE(vs.max_version, 0) AS max_version
    FROM projects p
    LEFT JOIN version_stats vs ON vs.project_id = p.id
    WHERE p.head_version IS DISTINCT FROM COALESCE(vs.max_version, 0)
    UNION ALL
    SELECT
        p.id AS project_id,
        'version_sequence_gap' AS issue,
        p.head_version,
        COALESCE(vs.max_version, 0) AS max_version
    FROM projects p
    JOIN version_stats vs ON vs.project_id = p.id
    WHERE vs.max_version <> vs.version_count
    UNION ALL
    SELECT
        p.id AS project_id,
        'missing_active_version' AS issue,
        p.head_version,
        COALESCE(vs.max_version, 0) AS max_version
    FROM projects p
    JOIN version_stats vs ON vs.project_id = p.id
    WHERE vs.max_version > 0
      AND p.active_version_id IS NULL;
$$;

REVOKE ALL ON FUNCTION audit_project_revision_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION audit_project_revision_history() TO authenticated, service_role;

-- 7. Drop older 002 signatures before installing hardened functions
DROP FUNCTION IF EXISTS commit_project_revision(
    UUID, UUID, TEXT, INT, JSONB, TEXT, TEXT, TEXT, TEXT[], TEXT, JSONB, JSONB, JSONB, TEXT, TEXT
);
DROP FUNCTION IF EXISTS save_pascal_scene_settings(
    UUID, INT, JSONB, JSONB, JSONB, TEXT
);

-- 8. Hardened atomic commit_project_revision
CREATE OR REPLACE FUNCTION commit_project_revision(
    p_project_id TEXT,
    p_owner_id UUID,
    p_name TEXT,
    p_expected_base_version INT,
    p_canonical_building JSONB,
    p_canonical_hash TEXT,
    p_geometry_hash TEXT DEFAULT '',
    p_source TEXT DEFAULT 'manual',
    p_archlang_dsl TEXT DEFAULT NULL,
    p_locked_room_ids TEXT[] DEFAULT '{}',
    p_idempotency_key TEXT DEFAULT NULL,
    p_scene_json JSONB DEFAULT NULL,
    p_scene_warnings JSONB DEFAULT '[]'::jsonb,
    p_scene_settings JSONB DEFAULT '{}'::jsonb,
    p_last_modified_by TEXT DEFAULT 'manual',
    p_project_status TEXT DEFAULT 'ready'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT := current_setting('role', true);
    v_auth_uid UUID := auth.uid();
    v_owner_id UUID;
    v_head INT := 0;
    v_next_version INT;
    v_existing_version RECORD;
    v_current_row RECORD;
    v_new_version_id UUID;
    v_now TIMESTAMPTZ := NOW();
    v_effective_name TEXT;
    v_building JSONB := p_canonical_building;
BEGIN
    IF p_project_id IS NULL OR length(trim(p_project_id)) = 0 THEN
        RAISE EXCEPTION 'p_project_id must not be empty' USING ERRCODE = '22023';
    END IF;

    -- Transaction-level advisory lock prevents race on concurrent first creation
    PERFORM pg_advisory_xact_lock(hashtext('project_rev:' || p_project_id));

    SELECT id, owner_id, head_version, name
    INTO v_current_row
    FROM projects
    WHERE id = p_project_id
    FOR UPDATE;

    IF v_role IS DISTINCT FROM 'service_role' THEN
        IF v_auth_uid IS NULL THEN
            RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
        END IF;
        IF FOUND THEN
            IF v_current_row.owner_id IS DISTINCT FROM v_auth_uid THEN
                RAISE EXCEPTION 'Not authorized to modify project %', p_project_id USING ERRCODE = '42501';
            END IF;
            v_owner_id := v_current_row.owner_id;
        ELSE
            IF p_owner_id IS NOT NULL AND p_owner_id IS DISTINCT FROM v_auth_uid THEN
                RAISE EXCEPTION 'Owner mismatch on project creation' USING ERRCODE = '42501';
            END IF;
            v_owner_id := v_auth_uid;
        END IF;
    ELSE
        v_owner_id := COALESCE(v_current_row.owner_id, p_owner_id);
    END IF;

    IF v_current_row.id IS NOT NULL THEN
        v_head := COALESCE(v_current_row.head_version, 0);
        IF v_head = 0 THEN
            SELECT COALESCE(MAX(version_number), 0) INTO v_head
            FROM project_versions
            WHERE project_id = p_project_id;
        END IF;
    ELSE
        v_head := 0;
    END IF;

    -- Idempotency check executes inside the project lock and verifies both hashes
    IF p_idempotency_key IS NOT NULL THEN
        SELECT version_number, base_version_number, canonical_hash, geometry_hash, canonical_building, created_at
        INTO v_existing_version
        FROM project_versions
        WHERE project_id = p_project_id
          AND idempotency_key = p_idempotency_key
        LIMIT 1;

        IF FOUND THEN
            IF v_existing_version.canonical_hash IS DISTINCT FROM COALESCE(p_canonical_hash, '')
               OR (
                   length(COALESCE(p_geometry_hash, '')) > 0
                   AND length(COALESCE(v_existing_version.geometry_hash, '')) > 0
                   AND v_existing_version.geometry_hash IS DISTINCT FROM p_geometry_hash
               )
            THEN
                SELECT canonical_hash, canonical_building
                INTO v_current_row
                FROM project_versions
                WHERE project_id = p_project_id AND version_number = v_head
                LIMIT 1;

                RETURN jsonb_build_object(
                    'status', 'idempotency_conflict',
                    'currentRevision', v_head,
                    'currentHash', COALESCE(v_current_row.canonical_hash, v_existing_version.canonical_hash),
                    'currentBuilding', COALESCE(v_current_row.canonical_building, v_existing_version.canonical_building)
                );
            END IF;

            RETURN jsonb_build_object(
                'status', 'idempotent_replay',
                'versionNumber', v_existing_version.version_number,
                'baseVersionNumber', v_existing_version.base_version_number,
                'canonicalHash', v_existing_version.canonical_hash,
                'geometryHash', v_existing_version.geometry_hash,
                'building', v_existing_version.canonical_building,
                'savedAt', v_existing_version.created_at
            );
        END IF;
    END IF;

    -- Explicit missing-base guard when project already has revisions
    IF v_head > 0 AND p_expected_base_version IS NULL THEN
        SELECT canonical_hash, canonical_building
        INTO v_existing_version
        FROM project_versions
        WHERE project_id = p_project_id AND version_number = v_head
        LIMIT 1;

        RETURN jsonb_build_object(
            'status', 'missing_base_revision',
            'currentRevision', v_head,
            'currentHash', v_existing_version.canonical_hash,
            'currentBuilding', v_existing_version.canonical_building
        );
    END IF;

    -- Optimistic concurrency check when base is stale or mismatched
    IF p_expected_base_version IS NOT NULL AND v_head <> p_expected_base_version THEN
        SELECT canonical_hash, canonical_building
        INTO v_existing_version
        FROM project_versions
        WHERE project_id = p_project_id AND version_number = v_head
        LIMIT 1;

        RETURN jsonb_build_object(
            'status', 'conflict',
            'currentRevision', v_head,
            'currentHash', v_existing_version.canonical_hash,
            'currentBuilding', v_existing_version.canonical_building
        );
    END IF;

    v_next_version := v_head + 1;
    v_effective_name := COALESCE(NULLIF(trim(p_name), ''), v_current_row.name, 'Untitled Project');

    IF v_current_row.id IS NULL THEN
        INSERT INTO projects (id, owner_id, name, status, head_version, created_at, updated_at)
        VALUES (p_project_id, v_owner_id, v_effective_name, 'ready', 0, v_now, v_now);
    END IF;

    -- Store the verbatim stamped canonical_building provided by the caller so hashes match 1:1
    INSERT INTO project_versions (
        project_id,
        version_number,
        base_version_number,
        canonical_building,
        canonical_hash,
        geometry_hash,
        archlang_dsl,
        locked_room_ids,
        source,
        idempotency_key,
        created_at
    ) VALUES (
        p_project_id,
        v_next_version,
        v_head,
        v_building,
        COALESCE(p_canonical_hash, ''),
        COALESCE(p_geometry_hash, ''),
        p_archlang_dsl,
        COALESCE(p_locked_room_ids, '{}'),
        COALESCE(NULLIF(trim(p_source), ''), 'manual'),
        p_idempotency_key,
        v_now
    )
    RETURNING id INTO v_new_version_id;

    UPDATE projects
    SET
        name = v_effective_name,
        head_version = v_next_version,
        active_version_id = v_new_version_id,
        status = CASE
            WHEN p_project_status IN ('draft', 'generating', 'ready', 'archived') THEN p_project_status
            ELSE 'ready'
        END,
        updated_at = v_now
    WHERE id = p_project_id;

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
            COALESCE(p_canonical_hash, ''),
            p_scene_json,
            COALESCE(p_scene_warnings, '[]'::JSONB),
            COALESCE(p_scene_settings, '{}'::JSONB),
            COALESCE(p_last_modified_by, p_source, 'manual'),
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
            geometry_hash,
            scene_json,
            scene_settings,
            warnings,
            last_modified_by,
            updated_at
        ) VALUES (
            p_project_id,
            v_next_version,
            COALESCE(p_canonical_hash, ''),
            COALESCE(p_geometry_hash, ''),
            p_scene_json,
            COALESCE(p_scene_settings, '{}'::JSONB),
            COALESCE(p_scene_warnings, '[]'::JSONB),
            COALESCE(p_last_modified_by, p_source, 'manual'),
            v_now
        )
        ON CONFLICT (project_id, base_revision) DO UPDATE SET
            canonical_hash = EXCLUDED.canonical_hash,
            geometry_hash = EXCLUDED.geometry_hash,
            scene_json = EXCLUDED.scene_json,
            scene_settings = EXCLUDED.scene_settings,
            warnings = EXCLUDED.warnings,
            last_modified_by = EXCLUDED.last_modified_by,
            updated_at = EXCLUDED.updated_at;
    END IF;

    RETURN jsonb_build_object(
        'status', 'committed',
        'versionNumber', v_next_version,
        'baseVersionNumber', v_head,
        'canonicalHash', COALESCE(p_canonical_hash, ''),
        'geometryHash', COALESCE(p_geometry_hash, ''),
        'building', v_building,
        'savedAt', v_now
    );
END;
$$;

REVOKE ALL ON FUNCTION commit_project_revision(
    TEXT, UUID, TEXT, INT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT[], TEXT, JSONB, JSONB, JSONB, TEXT, TEXT
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION commit_project_revision(
    TEXT, UUID, TEXT, INT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT[], TEXT, JSONB, JSONB, JSONB, TEXT, TEXT
) TO authenticated, service_role;

-- 9. Hardened atomic save_pascal_scene_settings
CREATE OR REPLACE FUNCTION save_pascal_scene_settings(
    p_project_id TEXT,
    p_expected_base_revision INT,
    p_scene_json JSONB,
    p_scene_settings JSONB DEFAULT '{}'::jsonb,
    p_warnings JSONB DEFAULT '[]'::jsonb,
    p_last_modified_by TEXT DEFAULT 'scene_settings'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT := current_setting('role', true);
    v_auth_uid UUID := auth.uid();
    v_project RECORD;
    v_head INT := 0;
    v_hash TEXT := '';
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SELECT id, owner_id, head_version
    INTO v_project
    FROM projects
    WHERE id = p_project_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    IF v_role IS DISTINCT FROM 'service_role' THEN
        IF v_auth_uid IS NULL OR v_project.owner_id IS DISTINCT FROM v_auth_uid THEN
            RAISE EXCEPTION 'Not authorized to modify project %', p_project_id USING ERRCODE = '42501';
        END IF;
    END IF;

    v_head := COALESCE(v_project.head_version, 0);
    IF p_expected_base_revision IS NULL OR p_expected_base_revision < 1 THEN
        RETURN jsonb_build_object(
            'status', 'missing_base_revision',
            'currentRevision', v_head
        );
    END IF;

    IF v_head <> p_expected_base_revision THEN
        RETURN jsonb_build_object(
            'status', 'conflict',
            'currentRevision', v_head
        );
    END IF;

    SELECT canonical_hash INTO v_hash
    FROM project_versions
    WHERE project_id = p_project_id AND version_number = v_head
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

REVOKE ALL ON FUNCTION save_pascal_scene_settings(
    TEXT, INT, JSONB, JSONB, JSONB, TEXT
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION save_pascal_scene_settings(
    TEXT, INT, JSONB, JSONB, JSONB, TEXT
) TO authenticated, service_role;
