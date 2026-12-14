'use client'
import { useState } from 'react'
import { useDebounce } from './crm-common'
import { ErrorBox, useData } from './kit'
export function ContactPicker() {
  const [search, setSearch] = useState('')
  const query = useDebounce(search)
  const result = useData<{ rows: { id: string; name: string; email: string; source: string }[] }>(
    'contacts/list',
    { filters: { q: query, suppressed: false } },
    false
  )
  return (
    <>
      <label className="field">
        Find a contact
        <input
          type="search"
          placeholder="Name, email or channel address"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <ErrorBox error={result.error} />
      <label className="field">
        Contact
        <select key={query} name="contactId" required defaultValue="">
          <option value="">
            {result.loading ? 'Searching…' : result.data?.rows.length ? 'Select a contact' : 'No matches'}
          </option>
          {query === search &&
            result.data?.rows.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.email || c.source + ' · ' + c.id.slice(0, 8)}
              </option>
            ))}
        </select>
      </label>
    </>
  )
}
