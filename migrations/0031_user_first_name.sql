-- First name of a user, for the greeting on the start page ("Guten Morgen, Christian").
-- Optional: without it the cockpit derives one from the username where it can.
ALTER TABLE users ADD COLUMN first_name VARCHAR(64) NULL AFTER username;
