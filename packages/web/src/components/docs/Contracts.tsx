import { SILLU_CONTRACTS, TAPEOUT_CONTRACTS, sourcifyUrl, type Deployed } from "@/lib/deployment.ts";
import { addressUrl } from "@/lib/site.ts";

/**
 * The contracts table of the docs. Every address is read from the same constants the site itself
 * calls, so the docs cannot name a contract the site does not use.
 */
export function ContractTable({ group }: { group: "sillu" | "tapeout" }) {
  const rows: Deployed[] = group === "sillu" ? SILLU_CONTRACTS : TAPEOUT_CONTRACTS;
  return (
    <table className="docs-contracts">
      <thead>
        <tr>
          <th>Contract</th>
          <th>Address on X Layer</th>
          <th>What it does</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.key}>
            <td>{c.name}</td>
            <td>
              <a href={addressUrl(c.address)} target="_blank" rel="noreferrer">
                <code>{c.address}</code>
              </a>
              {c.verified ? (
                <>
                  {" "}
                  <a className="docs-source-link" href={sourcifyUrl(c.address)} target="_blank" rel="noreferrer">
                    source
                  </a>
                </>
              ) : null}
            </td>
            <td>{c.job}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One contract's address inline, by its name in the list. */
export function Address({ of }: { of: string }) {
  const found = [...SILLU_CONTRACTS, ...TAPEOUT_CONTRACTS].find((c) => c.key === of);
  if (found === undefined) throw new Error(`docs: no contract called ${of}`);
  return (
    <a href={addressUrl(found.address)} target="_blank" rel="noreferrer">
      <code>{found.address}</code>
    </a>
  );
}
