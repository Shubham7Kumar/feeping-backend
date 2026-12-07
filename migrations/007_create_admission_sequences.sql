-- Maintain independent yearly admission sequences per organization.
CREATE TABLE organization_admission_sequences (
    organization_id UUID NOT NULL
        REFERENCES organizations(id)
        ON DELETE CASCADE,

    admission_year INTEGER NOT NULL
        CHECK (admission_year BETWEEN 2000 AND 9999),

    last_sequence INTEGER NOT NULL DEFAULT 100
        CHECK (last_sequence >= 100),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (organization_id, admission_year)
);
