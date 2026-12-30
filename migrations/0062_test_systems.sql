-- Test systems of the company apps (Kompanie-App-Template#702): an app an admin marked as a test
-- system says so in its reports ("test": true). The cockpit marks it, so nobody mistakes its
-- warnings for those of the real app. The default covers all older apps, which send no such field.
ALTER TABLE installations
    ADD COLUMN test_system TINYINT(1) NOT NULL DEFAULT 0;
