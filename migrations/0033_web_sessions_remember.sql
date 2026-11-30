-- "Stay logged in on this device": such a session has longer timeouts and a cookie that
-- survives closing the browser or the installed app (app/server/lib/session.ts).
ALTER TABLE web_sessions ADD COLUMN remember TINYINT(1) NOT NULL DEFAULT 0 AFTER user_id;
