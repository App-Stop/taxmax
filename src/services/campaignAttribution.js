let pendingToken = null;
const storage = (action, ...args) => {
  try { return sessionStorage[action](...args); } catch { return null; }
};

export function captureCampaignArrival() {
  const params = new URLSearchParams(window.location.search);
  const hasCampaign = params.has('campaignToken') || params.has('campaignStatus');
  const token = params.get('campaignToken');
  const status = params.get('campaignStatus');
  if (hasCampaign) {
    // An expired/deleted link must not inherit attribution from an earlier visit.
    pendingToken = token || null;
    storage('removeItem', 'campaignToken');
    if (pendingToken) storage('setItem', 'campaignToken', pendingToken);
    params.delete('campaignToken');
    params.delete('campaignStatus');
    const search = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
  }
  return { arrived: hasCampaign, status: token ? null : status };
}

export const getCampaignToken = () => pendingToken || storage('getItem', 'campaignToken');
export function clearCampaignToken(usedToken) {
  if (getCampaignToken() !== usedToken) return;
  pendingToken = null;
  storage('removeItem', 'campaignToken');
}
