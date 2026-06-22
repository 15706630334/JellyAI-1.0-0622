DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS embedding_models (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  base_url TEXT NOT NULL,
  api_key_ciphertext TEXT NOT NULL,
  upstream_model TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS embedding_models_default_idx
  ON embedding_models(is_default DESC, created_at ASC)
  WHERE enabled = TRUE;

CREATE TABLE IF NOT EXISTS knowledge_bases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  module_key TEXT NOT NULL DEFAULT 'general',
  description TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, name)
);

ALTER TABLE knowledge_bases
  ADD COLUMN IF NOT EXISTS module_key TEXT NOT NULL DEFAULT 'general';

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT '',
  file_path TEXT NOT NULL,
  file_size BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'parsed', 'indexed', 'failed')),
  chunk_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  title TEXT,
  page_number INTEGER,
  content TEXT NOT NULL,
  token_estimate INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (document_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS knowledge_embeddings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chunk_id UUID NOT NULL REFERENCES knowledge_chunks(id) ON DELETE CASCADE,
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
  embedding_model TEXT NOT NULL,
  embedding_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'indexed' CHECK (status IN ('indexed', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (chunk_id, embedding_model)
);

ALTER TABLE knowledge_embeddings
  ADD COLUMN IF NOT EXISTS embedding_json JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'vector')
     AND NOT EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_name = 'knowledge_embeddings'
         AND column_name = 'embedding'
     ) THEN
    EXECUTE 'ALTER TABLE knowledge_embeddings ADD COLUMN embedding vector';
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS rag_query_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
  knowledge_base_id UUID REFERENCES knowledge_bases(id) ON DELETE SET NULL,
  query TEXT NOT NULL,
  top_k INTEGER NOT NULL DEFAULT 5,
  min_score NUMERIC(8, 6) NOT NULL DEFAULT 0.2,
  hit_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'web_customer_service',
  external_customer_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  latest_message TEXT NOT NULL DEFAULT '',
  demand_summary TEXT NOT NULL DEFAULT '',
  intent_level TEXT NOT NULL DEFAULT 'low' CHECK (intent_level IN ('high', 'medium', 'low', 'risk')),
  demand_type TEXT NOT NULL DEFAULT 'other',
  followup_suggestion TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'following', 'won', 'lost', 'archived')),
  last_contact_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, source, external_customer_id)
);

CREATE TABLE IF NOT EXISTS customer_lead_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES customer_leads(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_lead_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES customer_leads(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  intent_level TEXT NOT NULL,
  demand_type TEXT NOT NULL,
  followup_suggestion TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS knowledge_bases_account_idx ON knowledge_bases(account_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS knowledge_bases_account_module_idx ON knowledge_bases(account_id, module_key, updated_at DESC);
CREATE INDEX IF NOT EXISTS knowledge_documents_kb_idx ON knowledge_documents(knowledge_base_id, created_at DESC);
CREATE INDEX IF NOT EXISTS knowledge_chunks_kb_idx ON knowledge_chunks(knowledge_base_id, chunk_index ASC);
CREATE INDEX IF NOT EXISTS knowledge_embeddings_kb_idx ON knowledge_embeddings(knowledge_base_id, created_at DESC);
CREATE INDEX IF NOT EXISTS rag_query_logs_account_idx ON rag_query_logs(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_leads_account_idx ON customer_leads(account_id, updated_at DESC);
