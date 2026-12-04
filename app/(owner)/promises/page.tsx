import { getPromises } from "@/lib/promises";
import { getVisitorStoreId } from "@/lib/demo";

export default async function PromisesPage() {
  const storeId = await getVisitorStoreId();
  const promises = await getPromises(storeId);

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">Promise Memory</h1>
      {promises.length === 0 ? (
        <p className="text-gray-500">No promises recorded yet. Forward a WhatsApp message to create one.</p>
      ) : (
        <div className="space-y-4">
          {promises.map((p) => (
            <div key={p.id} className="border rounded-lg p-4">
              <div className="flex justify-between items-start">
                <div>
                  <h2 className="font-semibold">{p.counterpartyName}</h2>
                  <p className="text-sm text-gray-600">
                    Promised {formatRupees(p.promisedAmountCents)} by {p.promisedDate}
                  </p>
                  <p className="text-sm">
                    Status: <span className="font-medium">{p.status}</span>
                  </p>
                  {p.obligationId && (
                    <p className="text-xs text-gray-500">For: {p.obligationType} {p.obligationId}</p>
                  )}
                  {p.sourceEvidence && (
                    <p className="text-xs text-gray-400 mt-1">Evidence: {p.sourceEvidence.slice(0, 100)}</p>
                  )}
                </div>
                <span className="text-xs bg-gray-100 px-2 py-1 rounded">v{p.version}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function formatRupees(cents: number): string {
  return `₹${(cents / 100).toLocaleString("en-IN")}`;
}