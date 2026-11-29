-- Several users with roles (super, purchasing, sales), created by a super user and invited by
-- a one-time link. The username is suggested from first and last name. roles is a comma-separated list; existing users (the owner) become super.
-- A user invited but not set up yet has an empty password_hash and totp_secret_enc: no
-- password verifies against an empty hash, in the PHP cockpit neither.
ALTER TABLE users
    ADD COLUMN last_name VARCHAR(64) NULL AFTER first_name,
    ADD COLUMN roles VARCHAR(64) NOT NULL DEFAULT '' AFTER first_name,
    ADD COLUMN email VARCHAR(255) NULL AFTER roles,
    ADD COLUMN disabled_at DATETIME NULL AFTER last_login_at;

UPDATE users SET roles = 'super';

-- Links to set the password and the authenticator app (new users, or after a reset). Only
-- the SHA-256 of the token is stored; a link works once and until expires_at (UTC).
CREATE TABLE user_invitations (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    UNIQUE KEY user_invitations_token (token_hash),
    KEY user_invitations_user (user_id),
    CONSTRAINT user_invitations_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
