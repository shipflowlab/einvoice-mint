(function (global) {
  'use strict';

  const GUMROAD_PRODUCT_ID = 'Rcet_Otvyq2J33J840hQ2A==';
  const STORAGE_KEY = 'einvoicemint_pro_license';

  function getSavedLicense() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function isPro() {
    const lic = getSavedLicense();
    return Boolean(lic && lic.valid === true);
  }

  function clearLicense() {
    localStorage.removeItem(STORAGE_KEY);
  }

  async function verifyGumroadKey(licenseKey) {
    const key = String(licenseKey || '').trim();
    if (!key) {
      return { ok: false, message: 'Please enter a valid Gumroad license key.' };
    }
    const body = new URLSearchParams({
      product_id: GUMROAD_PRODUCT_ID,
      license_key: key,
      increment_uses_count: 'true',
    });
    try {
      const res = await fetch('https://api.gumroad.com/v2/licenses/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const data = await res.json();
      if (data && data.success && !data.purchase?.refunded && !data.purchase?.chargebacked) {
        const record = {
          valid: true,
          key,
          email: data.purchase?.email || '',
          verifiedAt: new Date().toISOString(),
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
        return { ok: true, message: 'Pro license activated! Unlimited e-invoice batches unlocked.' };
      }
      return { ok: false, message: data?.message || 'License key could not be verified or was refunded.' };
    } catch (_) {
      return { ok: false, message: 'Network error contacting Gumroad verification API.' };
    }
  }

  global.EInvoiceLicense = {
    GUMROAD_PRODUCT_ID,
    isPro,
    getSavedLicense,
    clearLicense,
    verifyGumroadKey,
  };
})(window);
