// script.js

const root = document.documentElement;
const themeSelect = document.getElementById('theme');
const modeToggle = document.getElementById('mode');
const searchInput = document.getElementById('searchInput');
const searchBtn = document.getElementById('searchBtn');
const clearBtn = document.getElementById('clearBtn');
const resultsGrid = document.getElementById('results');
const emptyState = document.getElementById('emptyState');
const suggestList = document.getElementById('suggestList');

const statCount = document.getElementById('statCount');
const statPopulation = document.getElementById('statPopulation');
const statRegions = document.getElementById('statRegions');

const cardTemplate = document.getElementById('countryCardTemplate');
const skeletonTemplate = document.getElementById('skeletonTemplate');

const detailDialog = document.getElementById('detailDialog');
const detailTitle = document.getElementById('detailTitle');
const detailBody = document.getElementById('detailBody');
const detailClose = document.getElementById('detailClose');

const randomBtn = document.getElementById('randomBtn');
const favoritesBtn = document.getElementById('favoritesBtn');
const shareBtn = document.getElementById('shareBtn');

const toast = document.getElementById('toast');

const ALL_ENDPOINT = 'https://restcountries.com/v3.1/all?fields=name,cca2,cca3,flags,capital,region,population,languages,currencies,area,timezones,subregion,maps,idd';
const NAME_ENDPOINT = (name) => `https://restcountries.com/v3.1/name/${encodeURIComponent(name)}?fields=name,cca2,cca3,flags,capital,region,population,languages,currencies,area,timezones,subregion,maps,idd`;

let allCountries = []; // cached for autosuggest and random
let favorites = new Set(JSON.parse(localStorage.getItem('favorites') || '[]'));
let lastResults = []; // last search list
let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* Initial settings */
const savedTheme = localStorage.getItem('theme') || 'aurora';
const savedMode = localStorage.getItem('mode') || 'dark';
applyTheme(savedTheme);
applyMode(savedMode === 'light');
themeSelect.value = savedTheme;
modeToggle.checked = savedMode === 'light';

/* Register Service Worker */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

/* Fetch all countries for autosuggest and random */
initAllCountries();

/* Event listeners */
themeSelect.addEventListener('change', (e) => {
  applyTheme(e.target.value);
  localStorage.setItem('theme', e.target.value);
  pulseHeader();
});
modeToggle.addEventListener('change', (e) => {
  applyMode(e.target.checked);
  localStorage.setItem('mode', e.target.checked ? 'light' : 'dark');
  pulseHeader();
});
searchBtn.addEventListener('click', handleSearch);
clearBtn.addEventListener('click', () => {
  searchInput.value = '';
  clearResults();
  hideSuggestions();
  updateURL([]);
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleSearch();
  handleSuggestKey(e);
});
searchInput.addEventListener('input', debounce(handleSuggest, 150));
document.addEventListener('click', (e) => {
  if (!suggestList.contains(e.target) && e.target !== searchInput) hideSuggestions();
});

randomBtn.addEventListener('click', () => {
  if (!allCountries.length) return;
  const picks = pickRandom(allCountries, 6).map(c => c.name.common);
  searchInput.value = picks.join(', ');
  handleSearch();
});
favoritesBtn.addEventListener('click', () => {
  if (!favorites.size) return showToast('No favorites yet. Add some ⭐');
  const favNames = Array.from(favorites);
  searchInput.value = favNames.join(', ');
  handleSearch();
});
shareBtn.addEventListener('click', async () => {
  const query = searchInput.value.trim();
  const url = new URL(location.href);
  url.searchParams.set('q', query);
  const shareData = { title: 'World Explorer', text: 'Check out these countries', url: url.toString() };
  try {
    if (navigator.share) await navigator.share(shareData);
    else {
      await navigator.clipboard.writeText(shareData.url);
      showToast('Link copied to clipboard');
    }
  } catch {}
});

detailClose.addEventListener('click', () => detailDialog.close());
detailDialog.addEventListener('click', (e) => {
  const rect = detailDialog.getBoundingClientRect();
  const clickedOutside = !(e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom);
  if (clickedOutside) detailDialog.close();
});

/* Deep link support */
const urlQ = new URL(location.href).searchParams.get('q');
if (urlQ) {
  searchInput.value = urlQ;
  handleSearch();
}

/* Functions */
function applyTheme(theme) { root.setAttribute('data-theme', theme); }
function applyMode(isLight) { root.setAttribute('data-mode', isLight ? 'light' : 'dark'); }
function pulseHeader() {
  if (reducedMotion) return;
  const header = document.querySelector('.app-header');
  header.style.transition = 'transform 300ms ease';
  header.style.transform = 'translateY(-2px)';
  setTimeout(() => { header.style.transform = 'translateY(0)'; }, 180);
}

async function initAllCountries() {
  try {
    const res = await fetch(ALL_ENDPOINT, { cache: 'force-cache' });
    const json = await res.json();
    allCountries = json.filter(c => c?.name?.common);
  } catch {}
}

async function handleSearch() {
  const raw = searchInput.value.trim();
  if (!raw) {
    clearResults();
    updateURL([]);
    return;
  }
  updateURL(raw.split(',').map(s => s.trim()).filter(Boolean));
  const names = raw.split(',').map(s => s.trim()).filter(Boolean);

  showSkeletons(6);
  resultsGrid.setAttribute('aria-busy', 'true');
  hideSuggestions();

  try {
    const datasets = await Promise.all(names.map(fetchCountrySafe));
    const valid = datasets.flat().filter(Boolean);
    renderResults(valid);
    lastResults = valid;
    if (!valid.length) showToast('No results. Check spelling or try another name.');
  } catch {
    renderResults([]);
    showToast('Something went wrong. Please try again.');
  } finally {
    resultsGrid.setAttribute('aria-busy', 'false');
    clearSkeletons();
  }
}

async function fetchCountrySafe(name) {
  try {
    const res = await fetch(NAME_ENDPOINT(name), { cache: 'force-cache' });
    if (!res.ok) return null;
    const json = await res.json();
    return Array.isArray(json) ? json : [json];
  } catch {
    return null;
  }
}

function renderResults(countries) {
  resultsGrid.innerHTML = '';
  if (!countries.length) {
    emptyState.classList.remove('hidden');
    updateStats([], 0, new Set());
    return;
  }
  emptyState.classList.add('hidden');

  countries.sort((a, b) => (b.population || 0) - (a.population || 0));

  const regionsSet = new Set();
  let totalPopulation = 0;

  const fragment = document.createDocumentFragment();

  countries.forEach((data, i) => {
    const card = buildCard(data);
    card.style.animationDelay = `${i * 80}ms`;
    fragment.appendChild(card);

    if (data.region) regionsSet.add(data.region);
    if (data.population) totalPopulation += data.population;
  });

  resultsGrid.appendChild(fragment);
  updateStats(countries, totalPopulation, regionsSet);

  setupScrollReveal();
}

function buildCard(data) {
  const { name, flags, capital, region, population, languages, currencies, area, timezones, subregion, maps, cca3, idd } = data;

  const tpl = cardTemplate.content.cloneNode(true);
  const card = tpl.querySelector('.country-card');

  const flagImg = tpl.querySelector('.flag');
  const nameEl = tpl.querySelector('.name');
  const capitalEl = tpl.querySelector('.capital');
  const regionEl = tpl.querySelector('.region');
  const populationEl = tpl.querySelector('.population');
  const languagesEl = tpl.querySelector('.languages');
  const currencyEl = tpl.querySelector('.currency');

  const favBtn = tpl.querySelector('.fav-btn');
  const moreBtn = tpl.querySelector('.more-btn');

  flagImg.src = flags?.svg || flags?.png || '';
  flagImg.alt = `${name?.common || 'Country'} flag`;
  flagImg.loading = 'lazy';
  flagImg.decoding = 'async';

  nameEl.textContent = name?.common || 'Unknown';
  capitalEl.textContent = (Array.isArray(capital) ? capital[0] : capital) || '—';
  regionEl.textContent = region || '—';
  populationEl.textContent = formatNumber(population);

  const langs = languages ? Object.values(languages).join(', ') : '—';
  languagesEl.textContent = langs;

  const curr = currencies
    ? Object.values(currencies).map(c => `${c.name}${c.symbol ? ` (${c.symbol})` : ''}`).join(', ')
    : '—';
  currencyEl.textContent = curr;

  // Accent per region
  const hue = regionHue(region);
  card.style.setProperty('--accent', `hsl(${hue} 80% 70%)`);
  card.querySelector('.card-bg').style.background =
    `radial-gradient(600px 300px at 20% 20%, hsla(${hue} 80% 70% / .18), transparent),
     radial-gradient(700px 400px at 80% 30%, hsla(${hue + 40} 80% 70% / .14), transparent)`;

  // Favorites toggle
  const key = name?.common || cca3;
  if (favorites.has(key)) favBtn.classList.add('active');
  favBtn.addEventListener('click', () => {
    favorites.toggle ? favorites.toggle(key) : (favorites.has(key) ? favorites.delete(key) : favorites.add(key));
    localStorage.setItem('favorites', JSON.stringify(Array.from(favorites)));
    favBtn.classList.toggle('active');
    showToast(favorites.has(key) ? 'Added to favorites' : 'Removed from favorites');
  });

  // More details dialog
  moreBtn.addEventListener('click', () => {
    detailTitle.textContent = name?.official || name?.common || 'Details';
    detailBody.innerHTML = `
      <div class="meta">
        <div class="meta-item"><span class="meta-label">Common name</span><span class="meta-value">${name?.common || '—'}</span></div>
        <div class="meta-item"><span class="meta-label">Official name</span><span class="meta-value">${name?.official || '—'}</span></div>
        <div class="meta-item"><span class="meta-label">Subregion</span><span class="meta-value">${subregion || '—'}</span></div>
        <div class="meta-item"><span class="meta-label">Area</span><span class="meta-value">${area ? formatNumber(area) + ' km²' : '—'}</span></div>
        <div class="meta-item"><span class="meta-label">Timezones</span><span class="meta-value">${Array.isArray(timezones) ? timezones.join(', ') : (timezones || '—')}</span></div>
        <div class="meta-item"><span class="meta-label">Calling code</span><span class="meta-value">${idd?.root ? (idd.root + (idd.suffixes?.[0] || '')) : '—'}</span></div>
        <div class="meta-item"><span class="meta-label">Maps</span><span class="meta-value"><a href="${maps?.googleMaps || '#'}" target="_blank" rel="noopener">Open in Maps</a></span></div>
      </div>
    `;
    detailDialog.showModal();
  });

  // Keyboard: Enter opens details
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') moreBtn.click();
  });

  return card;
}

function regionHue(region) {
  switch (region) {
    case 'Asia': return 195;
    case 'Europe': return 265;
    case 'Africa': return 35;
    case 'Oceania': return 180;
    case 'Americas': return 340;
    case 'Antarctic': return 210;
    default: return 220;
  }
}

function updateStats(list, totalPopulation, regionsSet) {
  statCount.textContent = formatNumber(list.length);
  statPopulation.textContent = totalPopulation ? formatNumber(totalPopulation) : '—';
  statRegions.textContent = regionsSet.size ? `${regionsSet.size}` : '—';
  [statCount, statPopulation, statRegions].forEach(el => pulse(el));
}

function pulse(el) {
  if (reducedMotion) return;
  el.style.transition = 'transform 240ms ease, filter 240ms ease';
  el.style.transform = 'scale(1.06)';
  el.style.filter = 'brightness(1.15)';
  setTimeout(() => {
    el.style.transform = 'scale(1)';
    el.style.filter = 'brightness(1)';
  }, 240);
}

function formatNumber(n) {
  if (n == null || isNaN(n)) return '—';
  return Intl.NumberFormat('en-IN').format(n);
}

function clearResults() {
  resultsGrid.innerHTML = '';
  emptyState.classList.remove('hidden');
  updateStats([], 0, new Set());
}

function showSkeletons(count = 6) {
  clearSkeletons();
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    frag.appendChild(skeletonTemplate.content.cloneNode(true));
  }
  resultsGrid.appendChild(frag);
}
function clearSkeletons() {
  document.querySelectorAll('.card-skeleton').forEach(el => el.remove());
}

function setupScrollReveal() {
  const cards = document.querySelectorAll('.country-card');
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.style.animationPlayState = 'running';
        observer.unobserve(entry.target);
      }
    }
  }, { threshold: 0.12 });
  cards.forEach(card => observer.observe(card));
}

/* Subtle parallax effect */
document.addEventListener('mousemove', (e) => {
  if (reducedMotion) return;
  const y = (e.clientY / window.innerHeight - 0.5) * 2;
  document.querySelectorAll('.country-card').forEach(card => {
    card.style.transform = `translateY(${Math.max(-6, Math.min(6, -y * 6))}px) scale(1.01)`;
  });
});

/* Autosuggest */
function handleSuggest() {
  const q = searchInput.value.trim().toLowerCase();
  if (!q) return hideSuggestions();

  const pool = allCountries.length ? allCountries : [];
  const matches = pool
    .map(c => c.name.common)
    .filter(name => name.toLowerCase().startsWith(q))
    .slice(0, 10);

  renderSuggestions(matches);
}
function renderSuggestions(items) {
  suggestList.innerHTML = '';
  if (!items.length) return hideSuggestions();

  const frag = document.createDocumentFragment();
  items.forEach((text, idx) => {
    const li = document.createElement('li');
    li.id = `suggest-${idx}`;
    li.role = 'option';
    li.textContent = text;
    li.addEventListener('click', () => {
      mergeToken(text);
      hideSuggestions();
      handleSearch();
    });
    frag.appendChild(li);
  });
  suggestList.appendChild(frag);
  suggestList.classList.add('show');
  searchInput.setAttribute('aria-expanded', 'true');
}
function hideSuggestions() {
  suggestList.classList.remove('show');
  searchInput.setAttribute('aria-expanded', 'false');
}
function handleSuggestKey(e) {
  if (!suggestList.classList.contains('show')) return;
  const items = Array.from(suggestList.children);
  const currentIdx = items.findIndex(el => el.getAttribute('aria-selected') === 'true');

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    const nextIdx = currentIdx < items.length - 1 ? currentIdx + 1 : 0;
    setSelected(items, nextIdx);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    const prevIdx = currentIdx > 0 ? currentIdx - 1 : items.length - 1;
    setSelected(items, prevIdx);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const idx = currentIdx >= 0 ? currentIdx : 0;
    mergeToken(items[idx].textContent);
    hideSuggestions();
    handleSearch();
  } else if (e.key === 'Escape') {
    hideSuggestions();
  }
}
function setSelected(items, idx) {
  items.forEach(el => el.setAttribute('aria-selected', 'false'));
  items[idx].setAttribute('aria-selected', 'true');
  items[idx].scrollIntoView({ block: 'nearest' });
}
function mergeToken(text) {
  const raw = searchInput.value.trim();
  if (!raw) { searchInput.value = text; return; }
  const tokens = raw.split(',').map(s => s.trim()).filter(Boolean);
  if (!tokens.includes(text)) tokens.push(text);
  searchInput.value = tokens.join(', ');
}

/* URL sync */
function updateURL(tokens) {
  const url = new URL(location.href);
  const q = Array.isArray(tokens) ? tokens.join(', ') : tokens;
  if (q) url.searchParams.set('q', q);
  else url.searchParams.delete('q');
  history.replaceState(null, '', url.toString());
}

/* Debounce helper */
function debounce(fn, delay = 200) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), delay);
  };
}

/* Toast */
function showToast(msg = '') {
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 1600);
}

/* Random helper */
function pickRandom(arr, n = 1) {
  const copy = arr.slice();
  const picks = [];
  while (picks.length < n && copy.length) {
    const idx = Math.floor(Math.random() * copy.length);
    picks.push(copy.splice(idx, 1)[0]);
  }
  return picks;
}

/* Polyfill for Set.toggle (nice-to-have) */
if (!Set.prototype.toggle) {
  Set.prototype.toggle = function (val) {
    if (this.has(val)) this.delete(val); else this.add(val);
    return this;
  };
}