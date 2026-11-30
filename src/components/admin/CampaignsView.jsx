import { useState, useEffect } from 'react';
import { Icon, PageHeader, SearchField, ListState, primaryButton, secondaryButton } from './ui';
import useApiQuery from '../../hooks/useApiQuery';
import useDebouncedValue from '../../hooks/useDebouncedValue';
import { listCampaigns, copyCampaignLink, campaignErrorMessage } from '../../services/campaigns';
import CampaignModal from './CampaignModal';

const A = '/figma/admin';
const number = (value) => Number.isFinite(value) ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—';
const campaignDate = (value) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—';

export default function CampaignsView({ isAdmin, onNotify }) {
  const [filters, setFilters] = useState({ search: '', page: 1 });
  const [modal, setModal] = useState(null);
  const search = useDebouncedValue(filters.search.trim());
  const { data, loading, error, reload } = useApiQuery(`campaigns:${search}:${filters.page}`, () => listCampaigns({ search, page: filters.page }));
  const rows = data?.data || [];
  const pagination = data?.pagination;
  const pageCount = Math.max(1, pagination?.totalPages || 1);
  useEffect(() => {
    if (!loading && !error && filters.page > pageCount) {
      // A concurrent deletion can remove the current page on the server.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFilters((prev) => ({ ...prev, page: pageCount }));
    }
  }, [loading, error, filters.page, pageCount]);
  const copy = async (campaign) => onNotify(await copyCampaignLink(campaign.url) ? 'Link copied to clipboard' : 'Could not copy the link. Please copy the displayed URL manually.');
  const deleted = () => {
    setModal(null);
    if (rows.length === 1 && filters.page > 1) setFilters((prev) => ({ ...prev, page: prev.page - 1 }));
    else reload();
    onNotify('Campaign deleted');
  };
  const missing = () => {
    setModal(null);
    reload();
    onNotify('This campaign was deleted or could not be found.');
  };

  return (
    <div className="flex flex-col gap-[20px] w-full">
      <PageHeader title="Campaigns" subtitle="Share campaign links and QR codes, and track visits and verified sign-ups"
        action={isAdmin && <button type="button" onClick={() => setModal({ mode: 'create' })} className={primaryButton}><Icon src={`${A}/plus-white.svg`} size={20} />Create new</button>} />
      <div className="bg-white flex flex-col gap-[16px] rounded-[20px] overflow-hidden w-full">
        <div className="flex flex-wrap gap-[12px] items-center justify-between p-[16px] pb-0">
          <h2 className="font-bold text-[16px]">All campaigns</h2>
          <div className="flex flex-wrap gap-[10px] items-center">
            <SearchField value={filters.search} onChange={(value) => setFilters({ search: value, page: 1 })} placeholder="Search campaign titles" className="w-full sm:w-[260px]" />
            <button type="button" className={secondaryButton} disabled={loading} onClick={reload}>Refresh</button>
          </div>
        </div>
        {loading || error || !rows.length ? (
          <ListState loading={loading} error={error ? { message: campaignErrorMessage(error) } : null} onRetry={reload}
            empty={search ? 'No campaigns match your search.' : 'No campaigns yet.'} />
        ) : (
          <div className="overflow-x-auto w-full">
            <table className="w-full min-w-[1100px] text-left text-[14px]">
              <thead className="bg-[#f5f5f5] text-[12px] text-[#6a6a6a] uppercase">
                <tr>{['Title', 'Link', 'Expires (UTC)', 'Visits', 'Conversions', 'Rate', 'Created (UTC)', 'Actions'].map((label) => <th key={label} scope="col" className="px-[16px] py-[12px] whitespace-nowrap">{label}</th>)}</tr>
              </thead>
              <tbody>{rows.map((campaign) => (
                <tr key={campaign._id} className="border-b border-[#e8e8e8] hover:bg-[#fafafa]">
                  <td className="p-[16px] max-w-[240px]"><button type="button" onClick={() => setModal({ mode: 'view', campaign })} className="text-left font-semibold text-[#007fa9] hover:underline break-words">{campaign.title}</button></td>
                  <td className="p-[16px] max-w-[280px]"><span title={campaign.url} className="block truncate">{campaign.url || 'Link unavailable'}</span></td>
                  <td className="p-[16px] whitespace-nowrap">{campaignDate(campaign.expiresAt)}{campaign.isExpired && <span className="block text-[12px] text-[#b42318] font-semibold">Expired</span>}</td>
                  <td className="p-[16px]">{number(campaign.visits)}</td>
                  <td className="p-[16px]">{number(campaign.conversions)}</td>
                  <td className="p-[16px]">{number(campaign.conversionRate)}%</td>
                  <td className="p-[16px] whitespace-nowrap">{campaignDate(campaign.createdAt)}</td>
                  <td className="p-[10px]"><div className="flex items-center gap-[8px]">
                    <button type="button" disabled={!campaign.url} aria-label={`Copy link for ${campaign.title}`} onClick={() => copy(campaign)} className="p-[8px] rounded-full hover:bg-[#f5f5f5] disabled:opacity-50"><Icon src={`${A}/copy-simple.svg`} /></button>
                    {isAdmin && <button type="button" aria-label={`Edit ${campaign.title}`} onClick={() => setModal({ mode: 'edit', campaign })} className="p-[8px] rounded-full hover:bg-[#f5f5f5]"><Icon src={`${A}/pencil-simple.svg`} /></button>}
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <nav aria-label="Campaign pagination" className="flex flex-wrap gap-[12px] items-center justify-between px-[16px] pb-[16px] text-[14px]">
          <p role="status">{!loading && !error ? `${pagination?.totalCount ?? rows.length} campaigns · Page ${filters.page} of ${pageCount}` : ' '}</p>
          <div className="flex gap-[12px]">
            <button type="button" className="disabled:opacity-40" disabled={loading || filters.page <= 1} onClick={() => setFilters((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))}>Previous</button>
            <button type="button" className="disabled:opacity-40" disabled={loading || !!error || filters.page >= pageCount} onClick={() => setFilters((prev) => ({ ...prev, page: prev.page + 1 }))}>Next</button>
          </div>
        </nav>
      </div>
      {modal && <CampaignModal key={`${modal.mode}-${modal.campaign?._id || 'new'}`} mode={modal.mode} campaignId={modal.campaign?._id}
        isAdmin={isAdmin} onClose={() => setModal(null)} onSaved={reload} onDeleted={deleted} onMissing={missing} onNotify={onNotify} />}
    </div>
  );
}
