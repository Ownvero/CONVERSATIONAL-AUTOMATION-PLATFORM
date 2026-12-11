CREATE TABLE segments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE DEFAULT current_setting('app.wid')::uuid,
 name text NOT NULL,
 filters jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (workspace_id, name)
);

-- Retain only a tenant-qualified digest after erasure. New identities remain
-- blocked across re-imports, including when an administrator changes providers.
CREATE TABLE crm_suppressions (
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE DEFAULT current_setting('app.wid')::uuid,
 fingerprint bytea NOT NULL,
 global_opt_out boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (workspace_id, fingerprint)
);
CREATE FUNCTION crm_fingerprint(wid uuid, ch text, addr text) RETURNS bytea
 LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
 SELECT sha256(convert_to(wid::text || ':' || ch || ':' || lower(trim(addr)), 'UTF8'))
$$;
CREATE FUNCTION crm_deny_reimport() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE blocked boolean;
BEGIN
 SELECT global_opt_out INTO blocked FROM crm_suppressions WHERE workspace_id=new.workspace_id
   AND fingerprint=crm_fingerprint(new.workspace_id,new.channel,new.address);
 IF found THEN
   new.consent:='revoked';
   IF blocked THEN UPDATE contacts SET suppressed=true WHERE workspace_id=new.workspace_id AND id=new.contact_id; END IF;
 END IF;
 IF EXISTS(SELECT FROM contacts WHERE id=new.contact_id AND workspace_id=new.workspace_id AND suppressed)
 THEN new.consent:='revoked'; blocked:=true; END IF;
 IF new.consent='revoked' THEN
   INSERT INTO crm_suppressions (workspace_id,fingerprint,global_opt_out)
    VALUES(new.workspace_id,crm_fingerprint(new.workspace_id,new.channel,new.address),coalesce(blocked,false))
    ON CONFLICT(workspace_id,fingerprint) DO UPDATE SET global_opt_out=crm_suppressions.global_opt_out OR excluded.global_opt_out;
 END IF;
 RETURN new;
END $$;
CREATE TRIGGER crm_opt_out BEFORE INSERT OR UPDATE OF address,consent ON identities
 FOR EACH ROW EXECUTE FUNCTION crm_deny_reimport();

CREATE TABLE campaigns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE DEFAULT current_setting('app.wid')::uuid,
 UNIQUE(workspace_id,id),
 name text NOT NULL,
 channel text NOT NULL CHECK(channel IN ('email','sms','telegram','whatsapp')),
 connection_id uuid, FOREIGN KEY(workspace_id,connection_id) REFERENCES connections(workspace_id,id) ON DELETE SET NULL (connection_id),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','running','completed','cancelled')),
 test boolean NOT NULL DEFAULT false,
 filters jsonb NOT NULL,
 steps jsonb NOT NULL,
 scheduled_at timestamptz NOT NULL DEFAULT now(),
 rate integer NOT NULL CHECK(rate BETWEEN 1 AND 600),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE campaign_targets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE DEFAULT current_setting('app.wid')::uuid,
 campaign_id uuid NOT NULL, FOREIGN KEY(workspace_id,campaign_id) REFERENCES campaigns(workspace_id,id) ON DELETE CASCADE,
 contact_id uuid NOT NULL, FOREIGN KEY(workspace_id,contact_id) REFERENCES contacts(workspace_id,id) ON DELETE CASCADE,
 identity_id uuid NOT NULL, FOREIGN KEY(workspace_id,identity_id) REFERENCES identities(workspace_id,id) ON DELETE CASCADE,
 step integer NOT NULL DEFAULT 0,
 variant text NOT NULL CHECK(variant IN ('A','B')),
 status text NOT NULL DEFAULT 'waiting' CHECK(status IN ('waiting','queued','blocked','cancelled')),
 reason text NOT NULL DEFAULT '',
 due_at timestamptz NOT NULL,
 message_id uuid, FOREIGN KEY(workspace_id,message_id) REFERENCES messages(workspace_id,id) ON DELETE SET NULL (message_id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (workspace_id, campaign_id, identity_id, step)
);
CREATE INDEX crm_pending ON campaign_targets(workspace_id,campaign_id,status,due_at);
CREATE INDEX crm_target_people ON campaign_targets(workspace_id,contact_id);
CREATE INDEX crm_contacts_created ON contacts(workspace_id,created_at DESC,id);
CREATE INDEX crm_targets_channel ON identities(workspace_id,connection_id,consent,contact_id);
CREATE INDEX crm_contacts_updated ON contacts(workspace_id,updated_at);
CREATE INDEX crm_phone ON contacts(workspace_id,phone);
CREATE INDEX crm_inbound ON identities(workspace_id,contact_id,last_inbound);
CREATE INDEX crm_consent_history ON consents(workspace_id,contact_id,created_at DESC);

CREATE TABLE conversions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE DEFAULT current_setting('app.wid')::uuid,
 contact_id uuid NOT NULL, FOREIGN KEY(workspace_id,contact_id) REFERENCES contacts(workspace_id,id) ON DELETE CASCADE,
 campaign_id uuid, FOREIGN KEY(workspace_id,campaign_id) REFERENCES campaigns(workspace_id,id) ON DELETE SET NULL (campaign_id),
 variant text,
 name text NOT NULL,
 value numeric(15,2) NOT NULL,
 currency text NOT NULL,
 source text NOT NULL DEFAULT '',
 external_id text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,external_id)
);
CREATE INDEX crm_conversion_people ON conversions(workspace_id,contact_id);
CREATE INDEX crm_conversion_campaign ON conversions(workspace_id,campaign_id);

CREATE TABLE crm_activity (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE DEFAULT current_setting('app.wid')::uuid,
 contact_id uuid NOT NULL, FOREIGN KEY(workspace_id,contact_id) REFERENCES contacts(workspace_id,id) ON DELETE CASCADE,
 user_id uuid REFERENCES users ON DELETE SET NULL,
 action text NOT NULL,
 detail text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_activity_people ON crm_activity(workspace_id,contact_id,created_at DESC);

CREATE TABLE crm_forms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE DEFAULT current_setting('app.wid')::uuid,
 UNIQUE(workspace_id,id),
 name text NOT NULL,
 description text NOT NULL DEFAULT '',
 questions jsonb NOT NULL,
 tag text NOT NULL DEFAULT '',
 threshold integer NOT NULL,
 consent text NOT NULL DEFAULT '',
 embed_origin text NOT NULL DEFAULT '',
 active boolean NOT NULL DEFAULT true,
 views bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE crm_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE DEFAULT current_setting('app.wid')::uuid,
 form_id uuid NOT NULL, FOREIGN KEY(workspace_id,form_id) REFERENCES crm_forms(workspace_id,id) ON DELETE CASCADE,
 contact_id uuid NOT NULL, FOREIGN KEY(workspace_id,contact_id) REFERENCES contacts(workspace_id,id) ON DELETE CASCADE,
 referral text NOT NULL DEFAULT '',
 requested_opt_in boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_forms_entries ON crm_entries(workspace_id,form_id);
CREATE INDEX crm_entries_people ON crm_entries(workspace_id,contact_id);
