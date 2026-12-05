-- Persistent chat history and daily streaks.
--
-- chat_messages: one row per chat line, for general rooms and DMs. The sender
-- is stored as users.id, so a rename never rewrites history, and deleting a
-- user deletes their messages. Old rows are purged by the server
-- (CHAT_RETENTION_DAYS, default 90).
--
-- Streaks: users.streak and users.xp already exist (migration 4). This adds the
-- day of the last activity (UTC) and the best streak ever reached.

CREATE TABLE chat_messages (
    id         bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    room_id    text        NOT NULL,
    sender_id  uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    content    text        NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),

    -- Second line of defence: same rules ws.go enforces before the insert.
    CONSTRAINT chat_room_id_valid CHECK (room_id ~ '^[A-Za-z0-9_-]{1,64}$'),
    CONSTRAINT chat_content_len   CHECK (char_length(content) BETWEEN 1 AND 1000)
);

-- "Latest N messages of a room, older than X": the only read pattern.
CREATE INDEX chat_messages_room_idx    ON chat_messages (room_id, id DESC);
-- The retention purge.
CREATE INDEX chat_messages_created_idx ON chat_messages (created_at);

ALTER TABLE users
    ADD COLUMN last_active_day date,
    ADD COLUMN best_streak     integer NOT NULL DEFAULT 0,
    ADD CONSTRAINT users_best_streak_range CHECK (best_streak >= 0);
