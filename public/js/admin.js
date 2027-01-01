const $ = selector => document.querySelector(selector);
const api = async (path, options = {}) => {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
};

let authenticated = false;
let v2Access = null;
try {
  await api('/api/admin/session');
  authenticated = true;
} catch {
  location.replace('/admin/login.html');
}

let mustChangePassword = false;
if (authenticated) {
  try {
    const access = await api('/api/v2/admin/auth/me');
    v2Access = access.admin;
    mustChangePassword = !!access.admin.must_change_password;
    if (access.admin.role === 'owner' && !mustChangePassword) $('#admin-management-link').hidden = false;
  } catch { /* Legacy administrator session. */ }
  if (mustChangePassword) location.replace('/admin/new-dashboard.html');
}

if (authenticated && !mustChangePassword) {
  const tabs = ['overview', 'projects', 'services', 'enquiries', 'settings'];
  const tabPermissions = { overview: ['dashboard.view'], projects: ['projects.view','projects.manage'], services: ['services.manage'], enquiries: ['enquiries.view','enquiries.manage'], settings: ['settings.manage'] };
  const hasPermission = permission => !v2Access || v2Access.role === 'owner' || (v2Access.permissions || []).includes(permission);
  document.querySelectorAll('[data-tab]').forEach(button => {
    const permitted = tabPermissions[button.dataset.tab].some(hasPermission);
    button.hidden = !permitted;
    if (permitted) button.addEventListener('click', () => {
      document.querySelectorAll('[data-tab]').forEach(item => item.classList.toggle('active', item === button));
      tabs.forEach(tab => $(`#tab-${tab}`).classList.toggle('active', tab === button.dataset.tab));
      $('#page-title').textContent = button.textContent;
      loadTab(button.dataset.tab);
    });
  });

  $('#logout').addEventListener('click', async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); }
    finally { location.replace('/admin/login.html'); }
  });

  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));

  async function loadOverview() {
    const data = await api('/api/admin/summary');
    $('#count-projects').textContent = data.counts.projects;
    $('#count-drafts').textContent = data.counts.drafts;
    $('#count-enquiries').textContent = data.counts.newEnquiries;
    $('#recent-enquiries').innerHTML = table(data.recentEnquiries, ['name', 'email', 'service', 'status']);
  }

  function table(rows, fields) {
    if (!rows?.length) return '<p class="empty">Nothing here yet.</p>';
    return `<table class="data-table"><thead><tr>${fields.map(field => `<th>${esc(field.replace('_', ' '))}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${fields.map(field => `<td>${esc(row[field])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  async function loadProjects() {
    const data = await api('/api/admin/projects');
    const rows = data.projects || [];
    const canManageProjects = hasPermission('projects.manage');
    $('#new-project').hidden = !canManageProjects;
    $('#projects-list').innerHTML = rows.length ? `<table class="data-table"><thead><tr><th>Project</th><th>Category</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map(project => `<tr><td>${esc(project.title)}</td><td>${esc(project.category)}</td><td>${esc(project.status)}</td><td>${canManageProjects ? `<button class="small-btn" data-edit="${project.id}">Edit</button> <button class="small-btn" data-delete="${project.id}">Delete</button>` : 'View only'}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No projects yet. Add your first project.</p>';
    if (canManageProjects) rows.forEach(project => {
      $(`[data-edit="${project.id}"]`)?.addEventListener('click', () => editProject(project));
      $(`[data-delete="${project.id}"]`)?.addEventListener('click', async () => {
        if (confirm(`Delete ${project.title}?`)) {
          try { await api(`/api/admin/projects/${project.id}`, { method: 'DELETE' }); await loadProjects(); }
          catch (error) { alert(error.message); }
        }
      });
    });
  }

  function editProject(project = {}) {
    const form = $('#project-form');
    form.reset();
    Object.entries(project).forEach(([key, value]) => { if (form.elements[key]) form.elements[key].value = value ?? ''; });
    form.elements.id.value = project.id || '';
    $('#editor-title').textContent = project.id ? 'Edit project' : 'Add a project';
    $('#project-editor').hidden = false;
    $('#project-editor').scrollIntoView({ behavior: 'smooth' });
  }

  $('#new-project').addEventListener('click', () => editProject());
  $('#cancel-editor').addEventListener('click', () => { $('#project-editor').hidden = true; });
  $('#project-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const id = data.id;
    delete data.id;
    try {
      await api(id ? `/api/admin/projects/${id}` : '/api/admin/projects', {
        method: id ? 'PUT' : 'POST', body: JSON.stringify(data)
      });
      $('#project-message').textContent = 'Project saved.';
      $('#project-editor').hidden = true;
      await loadProjects();
    } catch (error) { $('#project-message').textContent = error.message; }
  });

  async function loadEnquiries() {
    const data = await api('/api/admin/enquiries');
    const rows = data.enquiries || [];
    const canManageEnquiries = hasPermission('enquiries.manage');
    $('#enquiries-list').innerHTML = rows.length ? `<table class="data-table"><thead><tr><th>Name</th><th>Service</th><th>Message</th><th>Status</th><th>Update</th></tr></thead><tbody>${rows.map(item => `<tr><td>${esc(item.name)}<br>${esc(item.email)}</td><td>${esc(item.service)}</td><td>${esc(item.message)}</td><td>${esc(item.status)}</td><td>${canManageEnquiries ? `<select data-status="${item.id}"><option value="new">New</option><option value="contacted">Contacted</option><option value="in_discussion">In discussion</option><option value="converted">Converted</option><option value="closed">Closed</option></select><button class="small-btn" data-save-enquiry="${item.id}">Save</button>` : 'View only'}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No enquiries received yet.</p>';
    if (canManageEnquiries) rows.forEach(item => {
      const select = $(`[data-status="${item.id}"]`);
      if (select) select.value = item.status;
      $(`[data-save-enquiry="${item.id}"]`)?.addEventListener('click', async () => {
        try {
          await api(`/api/admin/enquiries/${item.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: select.value, internal_notes: item.internal_notes || '' })
          });
          await loadEnquiries();
        } catch (error) { alert(error.message); }
      });
    });
  }

  async function loadServices() {
    const data = await api('/api/admin/services');
    const rows = data.services || [];
    $('#services-list').innerHTML = rows.map(service => `<form class="service-edit" data-service="${service.id}" style="padding:16px 0;border-bottom:1px solid var(--line)"><div class="field"><label>Service title</label><input name="title" value="${esc(service.title)}"></div><div class="field"><label>Summary</label><input name="summary" value="${esc(service.summary)}"></div><div class="field"><label>Details</label><textarea name="details">${esc(service.details)}</textarea></div><label><input type="checkbox" name="published" ${service.published ? 'checked' : ''}> Published</label> <button class="small-btn">Save service</button></form>`).join('');
    document.querySelectorAll('.service-edit').forEach(form => form.addEventListener('submit', async event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      data.published = form.elements.published.checked;
      try {
        await api(`/api/admin/services/${form.dataset.service}`, { method: 'PUT', body: JSON.stringify(data) });
        alert('Service updated.');
      } catch (error) { alert(error.message); }
    }));
  }

  async function loadSettings() {
    const data = await api('/api/admin/settings');
    const form = $('#settings-form');
    Object.entries(data.settings || {}).forEach(([key, value]) => { if (form.elements[key]) form.elements[key].value = value; });
  }

  $('#settings-form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
      $('#settings-message').textContent = 'Settings saved.';
    } catch (error) { $('#settings-message').textContent = error.message; }
  });

  async function loadTab(tab) {
    try {
      if (tab === 'overview') await loadOverview();
      if (tab === 'projects') await loadProjects();
      if (tab === 'services') await loadServices();
      if (tab === 'enquiries') await loadEnquiries();
      if (tab === 'settings') await loadSettings();
    } catch (error) { console.error(error); alert(error.message); }
  }

  const firstAllowedTab = tabs.find(tab => !document.querySelector(`[data-tab="${tab}"]`).hidden);
  if (firstAllowedTab) {
    const firstButton = document.querySelector(`[data-tab="${firstAllowedTab}"]`);
    document.querySelectorAll('[data-tab]').forEach(item => item.classList.toggle('active', item === firstButton));
    tabs.forEach(tab => $(`#tab-${tab}`).classList.toggle('active', tab === firstAllowedTab));
    $('#page-title').textContent = firstButton.textContent;
    await loadTab(firstAllowedTab);
  } else {
    $('#page-title').textContent = 'Account';
    $('#tab-overview').innerHTML = '<div class="panel"><p class="empty">Your account has no website-content permissions. Contact the Owner if you need access.</p></div>';
    $('#tab-overview').classList.add('active');
  }
}
