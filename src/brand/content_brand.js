// White label on job sites (LinkedIn, Naukri, Indeed). When the signed-in candidate is managed by an agency with
// white label on, the panels show the agency's name, logo and colour instead of "AutoApply CV".
// The brand comes from chrome.storage.local "cpBrand" (saved by the background from the quota reply).
// Does nothing at all for normal users (no observer runs).
(() => {
  if (window.__cpBrandLoaded) return;
  window.__cpBrandLoaded = true;

  const OUR_NAME = "AutoApply CV";
  let brand = null;
  let observer = null;
  let queued = false;

  function setTitleText(el, text) {
    // The title is "AutoApply CV <span sparkle>": change only the first text node.
    const node = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    const want = `${text} `;
    if (node) {
      if (node.textContent !== want) node.textContent = want;
    } else if (!el.children.length && el.textContent !== text) {
      el.textContent = text;
    }
  }

  function apply() {
    queued = false;
    const name = brand?.name || OUR_NAME;
    document.querySelectorAll('[id^="cp-"] .cp-title').forEach((el) => setTitleText(el, name));
    document.querySelectorAll('[id^="cp-"] .cp-orb-img').forEach((img) => {
      if (brand?.logo) {
        if (img.src !== brand.logo) {
          img.dataset.cpOrigSrc = img.dataset.cpOrigSrc || img.getAttribute("src") || "";
          img.src = brand.logo;
          img.alt = name;
        }
      } else if (img.dataset.cpOrigSrc !== undefined) {
        img.src = img.dataset.cpOrigSrc;
        delete img.dataset.cpOrigSrc;
      }
    });
    document.querySelectorAll('[title*="AutoApply CV"], [aria-label*="AutoApply CV"]').forEach((el) => {
      if (!brand) return;
      if (el.title) el.title = el.title.replace(OUR_NAME, name);
      const al = el.getAttribute("aria-label");
      if (al) el.setAttribute("aria-label", al.replace(OUR_NAME, name));
    });
    let style = document.getElementById("cp-brand-style");
    if (brand?.color) {
      if (!style) {
        style = document.createElement("style");
        style.id = "cp-brand-style";
        (document.head || document.documentElement).appendChild(style);
      }
      const css = `[id^="cp-"] .cp-orb{background:${brand.color} !important;}[id^="cp-"] .cp-title{color:inherit;}`;
      if (style.textContent !== css) style.textContent = css;
    } else if (style) {
      style.remove();
    }
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(apply);
  }

  function setBrand(next) {
    brand = next && next.name ? next : null;
    if (brand && !observer) {
      // Panels are built after load and rebuilt on page changes: re-apply when cp- nodes appear.
      observer = new MutationObserver((records) => {
        for (const r of records) {
          for (const n of r.addedNodes) {
            if (n.nodeType === 1 && (n.id?.startsWith?.("cp-") || n.querySelector?.('[id^="cp-"], .cp-title'))) return schedule();
          }
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    } else if (!brand && observer) {
      observer.disconnect();
      observer = null;
    }
    schedule();
  }

  try {
    chrome.storage.local.get("cpBrand").then((r) => setBrand(r?.cpBrand || null)).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.cpBrand) setBrand(changes.cpBrand.newValue || null);
    });
  } catch {
    // extension reloaded: nothing to do
  }
})();
