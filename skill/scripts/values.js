// skill/scripts/values.js
// Browser body script: read back the values currently in the form, keyed by the
// ids extract.js tagged. Run it after a resume upload and hand the result to
// `cli autofill check`, which compares it with the answers that should be there.
//
// Completion value: [{id, value}] for every tagged control, plus one entry per
// radio/checkbox group holding the selected option label ('' when none).
(function jaCollectValues() {
  function jaDeepQueryAll(root, selector) {
    const found = [];
    const visit = (node) => {
      if (!node || typeof node.querySelectorAll !== 'function') return;
      const matches = node.querySelectorAll(selector);
      for (let i = 0; i < matches.length; i++) found.push(matches[i]);
      const all = node.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) visit(all[i].shadowRoot);
      }
    };
    visit(root);
    return found;
  }

  function jaValueLabel(el) {
    const wrapping = el.closest ? el.closest('label') : null;
    if (wrapping) return String(wrapping.textContent || '').replace(/\s+/g, ' ').trim();
    const aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria) return String(aria).trim();
    const next = el.nextElementSibling;
    if (next && next.tagName === 'LABEL') {
      return String(next.textContent || '').replace(/\s+/g, ' ').trim();
    }
    return String((el.getAttribute && el.getAttribute('value')) || '');
  }

  const out = [];
  const groups = new Map();

  jaDeepQueryAll(document, '[data-jobapply-group]').forEach(function (el) {
    const id = el.getAttribute('data-jobapply-group');
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(el);
  });

  jaDeepQueryAll(document, '[data-jobapply-id]').forEach(function (el) {
    const id = el.getAttribute('data-jobapply-id');
    if (!id) return;
    const type = String((el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
    let value = '';
    if (type === 'file') {
      value = el.files && el.files[0] ? el.files[0].name : '';
    } else if (type === 'radio' || type === 'checkbox') {
      value = el.checked ? (jaValueLabel(el) || el.value || 'on') : '';
    } else {
      value = el.value != null ? el.value : (el.textContent || '');
    }
    out.push({ id: id, value: String(value) });
  });

  groups.forEach(function (members, id) {
    const selected = members
      .filter(function (el) { return el.checked; })
      .map(function (el) { return jaValueLabel(el) || el.value || 'on'; })
      .filter(Boolean);
    out.push({ id: id, value: selected.join(', ') });
  });

  return out;
})();
