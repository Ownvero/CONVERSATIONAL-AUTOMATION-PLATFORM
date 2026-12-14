-- Optional model embeddings are independent of the lexical pgvector hashes.
-- ai_chunks already has tenant RLS and cascades on source replacement/deletion.
alter table ai_chunks
  add column semantic_key text,
  add column semantic_vector real[] check (cardinality(semantic_vector) between 8 and 1024),
  add constraint semantic_pair check ((semantic_key is null) = (semantic_vector is null));
create index ai_semantic_key on ai_chunks(workspace_id,semantic_key) where semantic_key is not null;
