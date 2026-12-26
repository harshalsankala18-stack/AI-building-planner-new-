ALTER TABLE public.artifacts
    DROP CONSTRAINT artifacts_storage_provider_check,
    ADD CONSTRAINT artifacts_storage_provider_check CHECK (storage_provider IN ('local', 'r2', 's3'));
