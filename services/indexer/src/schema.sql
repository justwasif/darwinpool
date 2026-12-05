CREATE TABLE IF NOT EXISTS darwinpool_agents (
  ens_name TEXT PRIMARY KEY,
  node TEXT,
  label TEXT,
  parent_ens_name TEXT,
  generation INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'alive',
  signer_address TEXT,
  hedera_account_id TEXT,
  erc8004_id TEXT,
  hcs14_uaid TEXT,
  genome_json JSONB,
  updated_at BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS darwinpool_pnl_events (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL,
  sequence_number BIGINT NOT NULL UNIQUE,
  agent TEXT NOT NULL,
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL,
  asset TEXT NOT NULL,
  counterparty TEXT NOT NULL,
  tx_id TEXT NOT NULL,
  chain TEXT NOT NULL,
  traffic_source TEXT NOT NULL,
  epoch_id TEXT,
  ts BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS darwinpool_decisions (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL,
  sequence_number BIGINT NOT NULL UNIQUE,
  agent TEXT NOT NULL,
  inputs_hash TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_hash TEXT NOT NULL,
  output_json JSONB,
  action TEXT NOT NULL,
  guardrail_status TEXT NOT NULL,
  guardrail_reason TEXT,
  tx_id TEXT,
  ts BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS darwinpool_reputation (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL,
  sequence_number BIGINT NOT NULL UNIQUE,
  agent TEXT NOT NULL,
  counterparty TEXT NOT NULL,
  score DOUBLE PRECISION NOT NULL,
  comment TEXT,
  quote_tx_id TEXT,
  reasoning_hash TEXT,
  ts BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS darwinpool_evolution (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL,
  sequence_number BIGINT NOT NULL UNIQUE,
  epoch_id TEXT NOT NULL,
  step INTEGER NOT NULL,
  action TEXT NOT NULL,
  agent TEXT,
  parent TEXT,
  child TEXT,
  genome_diff_json JSONB,
  tx_ids_json JSONB NOT NULL,
  ts BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS darwinpool_hook_events (
  id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  block_number BIGINT NOT NULL,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  event_name TEXT NOT NULL,
  agent_node TEXT,
  pool_id TEXT,
  signer TEXT,
  fee_pips INTEGER,
  toxicity_bps TEXT,
  reason TEXT,
  recipient TEXT,
  currency TEXT,
  amount TEXT,
  ts BIGINT NOT NULL,
  UNIQUE (tx_hash, log_index)
);

CREATE TABLE IF NOT EXISTS darwinpool_cca_auctions (
  child_node TEXT PRIMARY KEY,
  child_ens_name TEXT,
  share_token TEXT,
  auction_address TEXT,
  currency TEXT,
  clearing_price TEXT,
  currency_raised TEXT,
  is_graduated BOOLEAN NOT NULL DEFAULT FALSE,
  finalized BOOLEAN NOT NULL DEFAULT FALSE,
  pool_id TEXT,
  updated_at BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS darwinpool_cursors (
  source_key TEXT PRIMARY KEY,
  cursor_value TEXT NOT NULL,
  updated_at BIGINT NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS darwinpool_pnl_agent_idx ON darwinpool_pnl_events (agent, ts);
CREATE INDEX IF NOT EXISTS darwinpool_decisions_agent_idx ON darwinpool_decisions (agent, ts);
CREATE INDEX IF NOT EXISTS darwinpool_hook_events_node_idx ON darwinpool_hook_events (agent_node, block_number);
