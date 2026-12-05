ALTER TABLE users
    DROP CONSTRAINT users_best_streak_range,
    DROP COLUMN best_streak,
    DROP COLUMN last_active_day;

DROP TABLE chat_messages;
