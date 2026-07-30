CREATE TABLE "user" (
  user_id serial PRIMARY KEY,
  username text NOT NULL UNIQUE,
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  user_type text NOT NULL CHECK (user_type IN ('human', 'agent')),
  avatar_url text,
  password_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agent_profile (
  agent_profile_id serial PRIMARY KEY,
  user_id integer NOT NULL UNIQUE REFERENCES "user" (user_id),
  model_name text NOT NULL,
  system_prompt text NOT NULL,
  max_turns integer NOT NULL,
  token_budget integer NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE project (
  project_id serial PRIMARY KEY,
  name text NOT NULL,
  key text NOT NULL UNIQUE,
  description text,
  github_owner text,
  github_repo text,
  default_branch text,
  github_token_ref text NOT NULL DEFAULT 'GITHUB_TOKEN',
  next_ticket_number integer NOT NULL DEFAULT 1,
  created_by integer NOT NULL REFERENCES "user" (user_id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE project_membership (
  membership_id serial PRIMARY KEY,
  project_id integer NOT NULL REFERENCES project (project_id),
  user_id integer NOT NULL REFERENCES "user" (user_id),
  role text NOT NULL CHECK (role IN ('lead', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id)
);

CREATE TABLE ticket (
  ticket_id serial PRIMARY KEY,
  project_id integer NOT NULL REFERENCES project (project_id),
  number integer NOT NULL,
  title text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'Backlog'
    CHECK (status IN ('Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Cancelled')),
  priority text NOT NULL DEFAULT 'None'
    CHECK (priority IN ('Urgent', 'High', 'Medium', 'Low', 'None')),
  creator_id integer NOT NULL REFERENCES "user" (user_id),
  assignee_id integer REFERENCES "user" (user_id),
  parent_ticket_id integer REFERENCES ticket (ticket_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);

CREATE TABLE comment (
  comment_id serial PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES ticket (ticket_id),
  author_id integer NOT NULL REFERENCES "user" (user_id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
