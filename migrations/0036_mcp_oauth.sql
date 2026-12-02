-- MCP server (app/server/lib/mcp): Claude reads the ERP at /mcp with an OAuth token. The cockpit
-- is its own authorization server; the user logs in with password and TOTP and confirms the
-- access once. Only SHA-256 hashes of codes, tokens and client secrets are stored.

-- Programs that registered themselves (OAuth Dynamic Client Registration, RFC 7591). Only
-- Claude's redirect addresses are accepted, see app/server/lib/mcp/oauth.ts.
CREATE TABLE oauth_clients (
    id CHAR(32) NOT NULL PRIMARY KEY,
    secret_hash CHAR(64) NULL,
    name VARCHAR(255) NOT NULL,
    -- JSON array of the registered redirect URIs.
    redirect_uris TEXT NOT NULL,
    auth_method VARCHAR(32) NOT NULL,
    created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One confirmed access of a user for a client ("Verbundene Apps"). Revoking it ends all its tokens.
CREATE TABLE oauth_grants (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    client_id CHAR(32) NOT NULL,
    scope VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL,
    last_used_at DATETIME NULL,
    revoked_at DATETIME NULL,
    KEY oauth_grants_user (user_id),
    CONSTRAINT oauth_grants_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT oauth_grants_client_fk FOREIGN KEY (client_id) REFERENCES oauth_clients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Authorization codes: valid for 10 minutes and once, bound to client, redirect URI and the
-- PKCE challenge (S256).
CREATE TABLE oauth_codes (
    code_hash CHAR(64) NOT NULL PRIMARY KEY,
    client_id CHAR(32) NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    redirect_uri VARCHAR(512) NOT NULL,
    challenge VARCHAR(128) NOT NULL,
    scope VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    CONSTRAINT oauth_codes_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT oauth_codes_client_fk FOREIGN KEY (client_id) REFERENCES oauth_clients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Access tokens (1 hour) and refresh tokens (30 days, replaced on every use). A refresh token
-- used a second time revokes its grant: someone else must have a copy.
CREATE TABLE oauth_tokens (
    token_hash CHAR(64) NOT NULL PRIMARY KEY,
    grant_id INT UNSIGNED NOT NULL,
    kind VARCHAR(8) NOT NULL,
    created_at DATETIME NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    KEY oauth_tokens_grant (grant_id),
    KEY oauth_tokens_expires (expires_at),
    CONSTRAINT oauth_tokens_grant_fk FOREIGN KEY (grant_id) REFERENCES oauth_grants (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every tool call through /mcp: who, which tool, whether it worked. Not the data it returned.
-- Also the basis of the rate limit per user.
CREATE TABLE mcp_calls (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    grant_id INT UNSIGNED NOT NULL,
    tool VARCHAR(64) NOT NULL,
    ok TINYINT(1) NOT NULL,
    created_at DATETIME NOT NULL,
    KEY mcp_calls_user_time (user_id, created_at),
    KEY mcp_calls_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
