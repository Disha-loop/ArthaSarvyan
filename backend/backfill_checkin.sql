SET SQL_SAFE_UPDATES = 0;

UPDATE users u
JOIN (
  SELECT user_id, MAX(logged_in_at) AS last_login
  FROM login_sessions
  GROUP BY user_id
) ls ON ls.user_id = u.id
SET u.last_checkin = ls.last_login
WHERE u.deadman_enabled = 1
  AND (u.last_checkin IS NULL OR u.last_checkin < ls.last_login);

SET SQL_SAFE_UPDATES = 1;
