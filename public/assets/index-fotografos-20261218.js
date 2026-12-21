// Votación de fotógrafos · Mejor técnica (Ensenada)
// Solo votan los 21 fotógrafos nominados, cada uno con su código
// personal corto de 6 caracteres. La página pide el código para
// entrar; el enlace personal lo puede llevar puesto (/?c=<código>)
// para no teclearlo. Sin cuentas. Top 3 que valen igual, un solo
// envío por código, sin votarse a sí mismo.

const root = document.querySelector('[data-generated-space-root]');

const params = new URLSearchParams(location.search);
const CODE_KEY = 'votacion_fotografos_codigo_v2';
function normalizeCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
let codigo = normalizeCode(params.get('c') || '');
if (!codigo) {
  try { codigo = normalizeCode(localStorage.getItem(CODE_KEY) || ''); } catch {}
}
let entering = false;

let state = null;
let selected = new Set();
let notice = '';
let loadError = '';
let submitting = false;
let confirming = false;

root.innerHTML = `
  <div class="page">
    <header>
      <div class="header-inner">
        <span class="badge">Solo fotógrafos nominados</span>
        <h1>Votación de fotógrafos · <span class="gold">Mejor técnica</span></h1>
        <p class="intro" id="intro">Esta es la votación entre fotógrafos, separada de la del público. Entra con tu <strong>código personal</strong> y elige tu <strong>top 3</strong> entre los 21 nominados: cada voto vale igual, solo se permite un envío y no puedes votarte a ti mismo.</p>
        <p class="total-pill" id="total-pill" hidden><span class="trophy" aria-hidden="true">🏆</span><span id="total-text"></span></p>
      </div>
    </header>
    <main id="main"></main>
    <footer>Votación entre fotógrafos · Tu código es personal, no lo compartas</footer>
    <div id="selection-slot"></div>
    <div id="modal-slot"></div>
  </div>
`;

const mainEl = document.getElementById('main');
const introEl = document.getElementById('intro');
const totalPill = document.getElementById('total-pill');
const totalText = document.getElementById('total-text');
const selectionSlot = document.getElementById('selection-slot');
const modalSlot = document.getElementById('modal-slot');

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function formatPercent(value) {
  if (value === null || value === undefined) return '';
  return `${Number(value).toLocaleString('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

async function postAction(action, args) {
  const res = await fetch('/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, args: { codigo, ...args } }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Algo falló. Intenta de nuevo.');
  return json.data;
}

function nomineeByKey(key) {
  return state?.nominees.find((n) => n.key === key);
}

function alreadyVoted() {
  return Array.isArray(state?.myVotes) && state.myVotes.length > 0;
}

function isSelf(key) {
  return state?.voter?.key === key;
}

function render() {
  if (!state) {
    totalPill.hidden = true;
    selectionSlot.innerHTML = '';
    modalSlot.innerHTML = '';
    if (entering) {
      mainEl.innerHTML = '<p class="loading">Entrando…</p>';
      return;
    }
    mainEl.innerHTML = `
      <div class="code-entry">
        <h2>Entra con tu código</h2>
        <p>Es el código personal de 6 caracteres que te pasaron por WhatsApp. Solo los fotógrafos nominados pueden votar aquí.</p>
        ${loadError ? `<p class="code-error" role="alert">${escapeHtml(loadError)}</p>` : ''}
        <label class="code-label" for="code-input">Tu código</label>
        <input id="code-input" class="code-input" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="9" placeholder="ABC-123" value="${escapeHtml(codigo)}" />
        <button type="button" class="code-button" id="code-enter">Entrar a votar</button>
      </div>`;
    const input = document.getElementById('code-input');
    const submitCode = () => {
      codigo = normalizeCode(input.value);
      loadState();
    };
    document.getElementById('code-enter')?.addEventListener('click', submitCode);
    input?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') submitCode();
    });
    if (!codigo) input?.focus();
    return;
  }

  totalPill.hidden = false;
  totalText.textContent = `${state.totalVotes.toLocaleString('es-MX')} ${state.totalVotes === 1 ? 'voto' : 'votos'} · ${state.totalVoters} de 21 fotógrafos ya votaron`;
  introEl.innerHTML = `Hola, <strong>${escapeHtml(state.voter.name)}</strong>. Esta es la votación entre fotógrafos, separada de la del público. Elige tu <strong>top 3</strong> entre los 21 nominados: cada voto vale igual, solo se permite un envío y no puedes votarte a ti mismo.`;

  const voted = alreadyVoted();
  const myNames = (state.myVotes || []).map((key) => nomineeByKey(key)?.name).filter(Boolean);
  const maxVisibleVotes = Math.max(0, ...state.nominees.map((n) => n.votes || 0));

  let html = '';
  if (notice) html += `<p class="notice" role="status">${escapeHtml(notice)}</p>`;
  if (voted) {
    html += `<div class="notice success">✓ Ya votaste por tu top 3: ${escapeHtml(myNames.join(', '))}. Así van los resultados:</div>`;
  }

  html += '<ul class="grid">';
  for (const nominee of state.nominees) {
    const self = isSelf(nominee.key);
    const isSelected = selected.has(nominee.key);
    const isMine = voted && state.myVotes.includes(nominee.key);
    const classes = ['card', isSelected ? 'selected' : '', isMine ? 'mine' : ''].join(' ').trim();
    html += `<li class="${classes}">`;
    if (nominee.rank !== null && nominee.rank !== undefined) {
      // Lugares 1-3 en verde (reconocimiento); 4-5 en rojo (cerca, fuera).
      const rankClass = nominee.rank <= 3 ? 'top' : 'near';
      html += `<span class="rank ${rankClass}" aria-label="Lugar ${nominee.rank}">#${nominee.rank}</span>`;
    }
    if (isSelected || isMine) html += '<span class="check" aria-hidden="true">✓</span>';
    if (nominee.logo) {
      html += `<img class="avatar logo" src="${escapeHtml(nominee.logo)}" alt="" loading="lazy" style="border-color:${escapeHtml(nominee.color)}" />`;
    } else {
      html += `<span class="avatar" aria-hidden="true" style="border-color:${escapeHtml(nominee.color)};color:${escapeHtml(nominee.color)};background-color:${escapeHtml(nominee.color)}1f">${escapeHtml(nominee.initials)}</span>`;
    }
    html += `<h2>${escapeHtml(nominee.name)}</h2>`;

    if (nominee.rank !== null && nominee.rank !== undefined && nominee.votes !== null) {
      const width = maxVisibleVotes > 0 ? Math.round((nominee.votes / maxVisibleVotes) * 100) : 0;
      const resultClass = nominee.rank <= 3 ? 'top' : 'near';
      html += `<div class="result ${resultClass}"><div class="result-line">${nominee.votes.toLocaleString('es-MX')} ${nominee.votes === 1 ? 'voto' : 'votos'} · ${formatPercent(nominee.percent)}</div><div class="bar" aria-hidden="true"><span style="width:${width}%"></span></div></div>`;
    } else if (state.totalVotes > 0) {
      html += '<div class="result outside">Por el momento fuera del top 5</div>';
    } else {
      html += '<div class="result outside">Esperando los primeros votos</div>';
    }

    if (self) {
      html += '<span class="my-vote-tag">Eres tú</span>';
    } else if (voted) {
      if (isMine) html += '<span class="my-vote-tag">Tu voto</span>';
    } else {
      const full = selected.size >= 3 && !isSelected;
      const label = isSelected ? 'Elegido ✓' : full ? 'Ya llevas 3' : 'Elegir';
      html += `<button type="button" class="choose" data-toggle="${escapeHtml(nominee.key)}" aria-pressed="${isSelected}" ${full || submitting ? 'disabled' : ''}>${label}</button>`;
    }
    html += '</li>';
  }
  html += '</ul>';
  html += '<p class="change-code"><button type="button" id="change-code">Entrar con otro código</button></p>';
  mainEl.innerHTML = html;
  document.getElementById('change-code')?.addEventListener('click', () => {
    codigo = '';
    state = null;
    selected = new Set();
    notice = '';
    loadError = '';
    try { localStorage.removeItem(CODE_KEY); } catch {}
    history.replaceState(null, '', location.pathname);
    render();
  });

  mainEl.querySelectorAll('[data-toggle]').forEach((button) => {
    button.addEventListener('click', () => toggleSelection(button.dataset.toggle));
  });

  renderSelectionBar();
  renderModal();
}

function renderSelectionBar() {
  if (!state || alreadyVoted()) {
    selectionSlot.innerHTML = '';
    return;
  }
  const names = [...selected].map((key) => nomineeByKey(key)?.name).filter(Boolean);
  const dots = [0, 1, 2].map((i) => `<span class="dot ${i < selected.size ? 'filled' : ''}"></span>`).join('');
  selectionSlot.innerHTML = `
    <div class="selection-bar">
      <div class="selection-inner">
        <div class="selection-count">
          <strong>${selected.size} de 3 elegidos</strong>
          <span class="selection-names">${names.length ? escapeHtml(names.join(' · ')) : 'Toca “Elegir” en tus 3 favoritos'}</span>
          <span class="dots" aria-hidden="true">${dots}</span>
        </div>
        <button type="button" class="confirm-button" id="open-confirm" ${selected.size !== 3 || submitting ? 'disabled' : ''}>Confirmar mi top 3</button>
      </div>
    </div>
  `;
  document.getElementById('open-confirm')?.addEventListener('click', () => {
    confirming = true;
    renderModal();
  });
}

function renderModal() {
  if (!confirming || !state || alreadyVoted() || selected.size !== 3) {
    modalSlot.innerHTML = '';
    return;
  }
  const chosen = [...selected].map(nomineeByKey).filter(Boolean);
  modalSlot.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">¿Votar por tu top 3?</h2>
        <p>Cada uno recibe un voto y valen igual. Es un solo envío con tu código personal y no se puede cambiar.</p>
        <ul>
          ${chosen.map((n) => `<li>${n.logo
            ? `<img class="mini-avatar logo" src="${escapeHtml(n.logo)}" alt="" style="border-color:${escapeHtml(n.color)}" />`
            : `<span class="mini-avatar" aria-hidden="true" style="border-color:${escapeHtml(n.color)};color:${escapeHtml(n.color)};background-color:${escapeHtml(n.color)}1f">${escapeHtml(n.initials)}</span>`}${escapeHtml(n.name)}</li>`).join('')}
        </ul>
        <div class="modal-actions">
          <button type="button" class="cancel" id="cancel-vote" ${submitting ? 'disabled' : ''}>Cancelar</button>
          <button type="button" class="vote-now" id="send-vote" ${submitting ? 'disabled' : ''}>${submitting ? 'Enviando…' : 'Sí, votar'}</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('cancel-vote')?.addEventListener('click', () => {
    confirming = false;
    renderModal();
  });
  document.getElementById('modal-backdrop')?.addEventListener('click', (event) => {
    if (event.target.id === 'modal-backdrop' && !submitting) {
      confirming = false;
      renderModal();
    }
  });
  document.getElementById('send-vote')?.addEventListener('click', sendVote);
  document.getElementById('send-vote')?.focus();
}

function toggleSelection(key) {
  if (alreadyVoted() || submitting || isSelf(key)) return;
  if (selected.has(key)) selected.delete(key);
  else if (selected.size < 3) selected.add(key);
  notice = '';
  render();
}

async function loadState() {
  if (!codigo) {
    loadError = '';
    render();
    return;
  }
  loadError = '';
  entering = true;
  render();
  try {
    state = await postAction('getState', {});
    // Código válido: se guarda en el teléfono para que al volver
    // entre directo y vea su voto, sin teclearlo otra vez.
    try { localStorage.setItem(CODE_KEY, codigo); } catch {}
    if (alreadyVoted()) selected = new Set(state.myVotes);
  } catch (error) {
    state = null;
    loadError = error.message || 'No se pudo cargar la votación.';
  } finally {
    entering = false;
  }
  render();
}

async function sendVote() {
  if (submitting || selected.size !== 3) return;
  submitting = true;
  renderModal();
  renderSelectionBar();
  try {
    const result = await postAction('castVote', { nomineeKeys: [...selected] });
    state = result.state;
    confirming = false;
    if (!result.counted) {
      const names = (state.myVotes || []).map((key) => nomineeByKey(key)?.name).filter(Boolean);
      notice = names.length
        ? `Ya habías votado por ${names.join(', ')}. Solo se cuenta un envío por fotógrafo.`
        : 'Ya habías votado. Solo se cuenta un envío por fotógrafo.';
    } else {
      notice = '';
    }
    selected = new Set(state.myVotes || []);
  } catch (error) {
    confirming = false;
    notice = error.message || 'No se pudo registrar tu voto. Revisa tu conexión e inténtalo otra vez.';
  } finally {
    submitting = false;
    render();
  }
}

loadState();
