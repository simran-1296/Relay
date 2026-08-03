CREATE TABLE session (
  session_id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES "user" (user_id),
  token_sha256 text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
