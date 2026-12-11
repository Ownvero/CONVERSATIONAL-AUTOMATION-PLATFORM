create index if not exists flow_split_totals_idx on flow_steps(workspace_id,flow_id,version desc,node_id,port) where kind='split';
