import { useMemo, useState } from 'react';
import { Database, Search } from 'lucide-react';
import { PageHeader, Panel, ProvenanceTag, StatusBadge } from '@/components/UiPrimitives';
import type { DisasterMemoryRecord, IntegrationStatus } from '@/types/disaster';
import { formatPct } from '@/utils/formatters';

interface DisasterMemoryPageProps {
  memoryRecords: DisasterMemoryRecord[];
  integrationStatus: IntegrationStatus;
}

export function DisasterMemoryPage({
  memoryRecords,
  integrationStatus,
}: DisasterMemoryPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memoryRecords.filter((rec) => {
      if (typeFilter !== 'ALL' && rec.infrastructureType !== typeFilter) return false;
      if (!q) return true;
      return (
        rec.assetName.toLowerCase().includes(q) ||
        rec.sectorCode.toLowerCase().includes(q) ||
        rec.changeSummary.toLowerCase().includes(q)
      );
    });
  }, [memoryRecords, searchQuery, typeFilter]);

  return (
    <div className="space-y-6">
      <PageHeader
        stageTag="02 · EVIDENCE — HISTORICAL BASELINES"
        title="Disaster Memory"
        description="Pre-event structural baselines compared against post-event observations to surface occluded or missing assets."
        context={<ProvenanceTag provenance="sample_demonstration" />}
        actions={
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative w-full sm:w-auto">
              <label htmlFor="memory-search-input" className="sr-only">
                Filter disaster memory records
              </label>
              <Search
                className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="memory-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter assets or sectors..."
                className="w-full rounded border border-[#283650] bg-[#0D131F] py-1.5 pl-8 pr-3 text-xs text-slate-200 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-cyan-400 sm:w-56"
              />
            </div>

            <label htmlFor="memory-type-filter" className="sr-only">
              Filter by infrastructure type
            </label>
            <select
              id="memory-type-filter"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="w-full rounded border border-[#283650] bg-[#0D131F] px-2.5 py-1.5 text-xs text-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-400 sm:w-auto"
            >
              <option value="ALL">All Asset Classes</option>
              <option value="bridge">Bridges</option>
              <option value="road_artery">Levees & Arterials</option>
              <option value="residential_block">Residential Clusters</option>
              <option value="substation">Power Substations</option>
              <option value="shelter">Evacuation Shelters</option>
            </select>
          </div>
        }
      />

      {/* Firebase Persistence Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1C273E] bg-[#0B1120] px-4 py-3 text-xs">
        <div className="flex items-center gap-2.5">
          <Database className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          <div>
            <span className="font-medium text-slate-200">Firebase Firestore Memory Store: </span>
            <span className="text-slate-400">
              {integrationStatus.firebaseConfigured
                ? 'Live Firestore project connected.'
                : 'Running on local Sample Demonstration Dataset (set VITE_FIREBASE_* env vars to enable cloud sync).'}
            </span>
          </div>
        </div>
        <StatusBadge
          label={integrationStatus.firebaseConfigured ? 'FIRESTORE LIVE' : 'LOCAL SAMPLE STORE'}
          tone={integrationStatus.firebaseConfigured ? 'emerald' : 'amber'}
        />
      </div>

      {/* Before vs Post-Event Comparison Table */}
      <Panel
        title="Baseline vs. Post-Event Change Ledger"
        subtitle={`Tracking ${filteredRecords.length} of ${memoryRecords.length} pre-event infrastructure baselines to expose assets hidden by cloud, smoke, or canopy`}
      >
        <div aria-live="polite" className="sr-only">
          Showing {filteredRecords.length} of {memoryRecords.length} baseline records.
        </div>
        {filteredRecords.length === 0 ? (
          <p className="text-xs text-slate-400">No baseline records match your filter criteria.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">
                Baseline vs. post-event infrastructure change ledger
              </caption>
              <thead>
                <tr className="border-b border-[#1C273E] font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  <th scope="col" className="py-2 pr-3 font-medium">Asset & Sector</th>
                  <th scope="col" className="py-2 px-3 font-medium">Pre-Event Baseline</th>
                  <th scope="col" className="py-2 px-3 font-medium">Current Observed State</th>
                  <th scope="col" className="py-2 px-3 font-medium">Delta Summary</th>
                  <th scope="col" className="py-2 pl-3 text-right font-medium">Conf.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151F33]">
                {filteredRecords.map((rec) => (
                  <tr key={rec.id} className="align-top hover:bg-[#11192C]/60">
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-cyan-300">
                          {rec.sectorCode}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">{rec.id}</span>
                      </div>
                      <div className="mt-0.5 font-medium text-slate-100">{rec.assetName}</div>
                      <div className="mt-1 font-mono text-[10px] text-slate-400">
                        Obs: {rec.sourceObservationIds.join(', ')}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-300">
                      <div>{rec.baselineState}</div>
                      <div className="mt-1 font-mono text-[10px] text-slate-400">
                        Ref: {rec.baselineDate}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-200">
                      <div>{rec.currentObservedState}</div>
                      <div className="mt-1 font-mono text-[10px] text-slate-400">
                        Updated: {rec.postEventDate}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-300">{rec.changeSummary}</td>
                    <td className="py-3 pl-3 text-right font-mono font-semibold">
                      <span
                        className={
                          rec.deltaConfidence >= 0.8
                            ? 'text-emerald-400'
                            : rec.deltaConfidence >= 0.5
                              ? 'text-amber-300'
                              : 'text-red-400'
                        }
                      >
                        {formatPct(rec.deltaConfidence)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
