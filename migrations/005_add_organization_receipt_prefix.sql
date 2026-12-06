
-- Migration: 005_add_organization_receipt_prefix.sql

-- 1. Generate a prefix from an organization name.
CREATE OR REPLACE FUNCTION generate_organization_receipt_prefix(
    organization_name TEXT
)
RETURNS VARCHAR(12)
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    words TEXT[];
    generated_prefix TEXT := '';
    i INTEGER;
BEGIN
    words := string_to_array(
        trim(
            regexp_replace(
                upper(organization_name),
                '[^A-Z0-9]+',
                ' ',
                'g'
            )
        ),
        ' '
    );

    IF words IS NULL OR cardinality(words) = 0
       OR words[1] = '' THEN
        RETURN 'ORG';
    END IF;

    IF cardinality(words) = 1 THEN
        RETURN left(words[1], 3);
    END IF;

    FOR i IN 1..LEAST(cardinality(words), 6) LOOP
        generated_prefix := generated_prefix || left(words[i], 1);
    END LOOP;

    RETURN generated_prefix;
END;
$$;

-- 2. Add the new column.
ALTER TABLE organizations
ADD COLUMN receipt_prefix VARCHAR(12);

-- 3. Backfill existing organizations.
UPDATE organizations
SET receipt_prefix = generate_organization_receipt_prefix(name);

-- 4. Make the prefix mandatory.
ALTER TABLE organizations
ALTER COLUMN receipt_prefix SET NOT NULL;

-- 5. Automatically generate a prefix for new organizations.
CREATE OR REPLACE FUNCTION set_organization_receipt_prefix()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.receipt_prefix IS NULL OR trim(NEW.receipt_prefix) = '' THEN
        NEW.receipt_prefix :=
            generate_organization_receipt_prefix(NEW.name);
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER organizations_receipt_prefix_before_insert
BEFORE INSERT ON organizations
FOR EACH ROW
EXECUTE FUNCTION set_organization_receipt_prefix();
