const filesList = document.getElementById('files-list');
const filesBack = document.getElementById('files-back');
const filesBreadcrumb = document.getElementById('files-breadcrumb');
const filesStatus = document.getElementById('files-status');
const filesOpen = document.getElementById('files-open');
const filesDownload = document.getElementById('files-download');
const filesDelete = document.getElementById('files-delete');
const fileEditor = document.getElementById('file-editor');
const fileEditorForm = document.getElementById('file-editor-form');
const fileEditorName = document.getElementById('file-editor-name');
const fileEditorContent = document.getElementById('file-editor-content');
const entryNameDialog = document.getElementById('entry-name-dialog');
const entryNameForm = document.getElementById('entry-name-form');
const entryNameInput = document.getElementById('entry-name-input');
const workspaceRoot = { id: 'root', name: 'Local workspace', kind: 'folder', parentId: null };
let currentPath = [workspaceRoot];
let selectedEntry = null;
let editingEntry = null;
let pendingEntryKind = null;

const fileDatabase = new Promise((resolve, reject) => {
  const request = indexedDB.open('fake-os-workspace', 1);
  request.onupgradeneeded = () => {
    const store = request.result.createObjectStore('entries', { keyPath: 'id' });
    store.createIndex('parentId', 'parentId', { unique: false });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error || new Error('Could not open local workspace storage.'));
  request.onblocked = () => reject(new Error('Close other Fake OS tabs to finish updating workspace storage.'));
});

function runFileTransaction(mode, operation) {
  return fileDatabase.then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction('entries', mode);
    let request;
    try {
      request = operation(transaction.objectStore('entries'));
    } catch (error) {
      transaction.abort();
      reject(error);
      return;
    }

    transaction.oncomplete = () => resolve(request ? request.result : undefined);
    transaction.onerror = () => reject(transaction.error || new Error('Workspace storage failed.'));
    transaction.onabort = () => reject(transaction.error || new Error('Workspace storage was interrupted.'));
  }));
}

function setFilesStatus(message, isError = false) {
  filesStatus.textContent = message;
  filesStatus.classList.toggle('error', isError);
}

async function initializeWorkspace() {
  const root = await runFileTransaction('readonly', (store) => store.get(workspaceRoot.id));
  if (root) return;

  const now = Date.now();
  const starterEntries = [
    { ...workspaceRoot, createdAt: now },
    { id: 'documents', name: 'Documents', kind: 'folder', parentId: workspaceRoot.id, createdAt: now },
    { id: 'pictures', name: 'Pictures', kind: 'folder', parentId: workspaceRoot.id, createdAt: now }
  ];
  await runFileTransaction('readwrite', (store) => {
    starterEntries.forEach((entry) => store.put(entry));
  });
}

async function renderFiles() {
  try {
    const currentFolder = currentPath[currentPath.length - 1];
    const entries = await runFileTransaction(
      'readonly',
      (store) => store.index('parentId').getAll(currentFolder.id)
    );
    entries.sort((first, second) => {
      if (first.kind !== second.kind) return first.kind === 'folder' ? -1 : 1;
      return first.name.localeCompare(second.name, undefined, { sensitivity: 'base' });
    });

    filesList.replaceChildren();
    entries.forEach((entry) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      const icon = document.createElement('span');
      const name = document.createElement('span');
      const detail = document.createElement('span');
      button.type = 'button';
      button.classList.add('file-entry');
      button.classList.toggle('selected', selectedEntry?.id === entry.id);
      button.setAttribute('aria-pressed', String(selectedEntry?.id === entry.id));
      icon.classList.add('file-entry-icon');
      icon.textContent = entry.kind === 'folder' ? '▰' : '▤';
      name.classList.add('file-entry-name');
      name.textContent = entry.name;
      detail.classList.add('file-entry-detail');
      detail.textContent = entry.kind === 'folder' ? 'Folder' : formatFileSize(entry.size || 0);
      button.append(icon, name, detail);
      button.addEventListener('click', () => selectEntry(entry, button));
      button.addEventListener('dblclick', () => openSelectedEntry(entry));
      item.appendChild(button);
      filesList.appendChild(item);
    });

    filesBreadcrumb.textContent = currentPath.map((folder) => folder.name).join(' / ');
    filesBack.classList.toggle('hidden', currentPath.length === 1);
    selectedEntry = entries.find((entry) => entry.id === selectedEntry?.id) || null;
    updateFileActions();
    setFilesStatus(entries.length === 0 ? 'This folder is empty.' : 'Stored in this browser');
  } catch (error) {
    setFilesStatus(`Could not load files: ${error.message}`, true);
    console.error('Could not load workspace files:', error);
  }
}

function selectEntry(entry, button) {
  selectedEntry = entry;
  filesList.querySelectorAll('.file-entry').forEach((row) => {
    const isSelected = row === button;
    row.classList.toggle('selected', isSelected);
    row.setAttribute('aria-pressed', String(isSelected));
  });
  updateFileActions();
}

function formatFileSize(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isEditableFile(entry) {
  return entry.kind === 'file' && (
    typeof entry.content === 'string' ||
    entry.mimeType?.startsWith('text/') ||
    /\.(txt|md|json|csv|log)$/i.test(entry.name)
  );
}

function updateFileActions() {
  const hasSelection = Boolean(selectedEntry);
  filesOpen.disabled = !hasSelection || (
    selectedEntry.kind === 'file' && !isEditableFile(selectedEntry)
  );
  filesDownload.disabled = !hasSelection || selectedEntry.kind !== 'file';
  filesDelete.disabled = !hasSelection;
}

function validEntryName(name) {
  return name.length > 0 && name !== '.' && name !== '..' && !/[\\/\u0000-\u001f]/.test(name);
}

async function nameIsAvailable(name, parentId, excludedId = null) {
  const siblings = await runFileTransaction(
    'readonly',
    (store) => store.index('parentId').getAll(parentId)
  );
  return !siblings.some((entry) =>
    entry.id !== excludedId && entry.name.toLowerCase() === name.toLowerCase()
  );
}

async function createWorkspaceEntry(kind, cleanName) {
  if (!validEntryName(cleanName)) {
    setFilesStatus('Use a name without slashes or control characters.', true);
    return;
  }

  try {
    const parentId = currentPath[currentPath.length - 1].id;
    if (!await nameIsAvailable(cleanName, parentId)) {
      setFilesStatus(`"${cleanName}" already exists in this folder.`, true);
      return;
    }
    const now = Date.now();
    const entry = {
      id: crypto.randomUUID(),
      name: cleanName,
      kind,
      parentId,
      createdAt: now,
      updatedAt: now
    };
    if (kind === 'file') {
      entry.content = '';
      entry.mimeType = 'text/plain';
      entry.size = 0;
    }
    await runFileTransaction('readwrite', (store) => store.put(entry));
    selectedEntry = entry;
    await renderFiles();
    if (kind === 'file') await editFile(entry);
    else setFilesStatus(`Created folder "${cleanName}".`);
  } catch (error) {
    setFilesStatus(`Could not create ${kind}: ${error.message}`, true);
    console.error(`Could not create workspace ${kind}:`, error);
  }
}

function requestEntryName(kind) {
  pendingEntryKind = kind;
  document.getElementById('entry-name-title').textContent =
    kind === 'folder' ? 'Create folder' : 'Create text file';
  entryNameInput.value = '';
  entryNameDialog.showModal();
  entryNameInput.focus();
}

entryNameForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pendingEntryKind) return;
  const kind = pendingEntryKind;
  const name = entryNameInput.value.trim();
  pendingEntryKind = null;
  entryNameDialog.close();
  await createWorkspaceEntry(kind, name);
});

function closeEntryNameDialog() {
  pendingEntryKind = null;
  entryNameDialog.close();
}

entryNameDialog.addEventListener('close', () => {
  pendingEntryKind = null;
});

document.getElementById('entry-name-cancel').addEventListener('click', closeEntryNameDialog);
document.getElementById('entry-name-close').addEventListener('click', closeEntryNameDialog);

async function openSelectedEntry(entry = selectedEntry) {
  if (!entry) return;
  if (entry.kind === 'folder') {
    currentPath.push(entry);
    selectedEntry = null;
    await renderFiles();
    return;
  }
  await editFile(entry);
}

async function editFile(entry) {
  try {
    const content = typeof entry.content === 'string'
      ? entry.content
      : entry.blob && isEditableFile(entry)
        ? await entry.blob.text()
        : null;
    if (content === null) {
      setFilesStatus('This file type can be downloaded but not edited here.', true);
      return;
    }
    editingEntry = entry;
    document.getElementById('file-editor-title').textContent = `Editing ${entry.name}`;
    fileEditorName.value = entry.name;
    fileEditorContent.value = content;
    fileEditor.showModal();
    fileEditorName.focus();
    fileEditorName.select();
  } catch (error) {
    setFilesStatus(`Could not open file: ${error.message}`, true);
    console.error('Could not open workspace file:', error);
  }
}

filesOpen.addEventListener('click', () => openSelectedEntry());

fileEditorForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!editingEntry) return;
  const name = fileEditorName.value.trim();
  if (!validEntryName(name)) {
    setFilesStatus('Use a name without slashes or control characters.', true);
    return;
  }

  try {
    if (!await nameIsAvailable(name, editingEntry.parentId, editingEntry.id)) {
      setFilesStatus(`"${name}" already exists in this folder.`, true);
      return;
    }
    const content = fileEditorContent.value;
    const updatedEntry = {
      ...editingEntry,
      name,
      content,
      blob: null,
      mimeType: 'text/plain',
      size: new Blob([content]).size,
      updatedAt: Date.now()
    };
    await runFileTransaction('readwrite', (store) => store.put(updatedEntry));
    selectedEntry = updatedEntry;
    editingEntry = null;
    fileEditor.close();
    await renderFiles();
    setFilesStatus(`Saved "${name}".`);
  } catch (error) {
    setFilesStatus(`Could not save file: ${error.message}`, true);
    console.error('Could not save workspace file:', error);
  }
});

function closeFileEditor() {
  editingEntry = null;
  fileEditor.close();
}

document.getElementById('file-editor-cancel').addEventListener('click', closeFileEditor);
document.getElementById('file-editor-close').addEventListener('click', closeFileEditor);
document.getElementById('files-new-file').addEventListener('click', () => requestEntryName('file'));
document.getElementById('files-new-folder').addEventListener('click', () => requestEntryName('folder'));

document.getElementById('files-import').addEventListener('click', () => {
  document.getElementById('files-import-input').click();
});

document.getElementById('files-import-input').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (!validEntryName(file.name)) {
      setFilesStatus('This file has a name that cannot be stored.', true);
      return;
    }
    const parentId = currentPath[currentPath.length - 1].id;
    if (!await nameIsAvailable(file.name, parentId)) {
      setFilesStatus(`"${file.name}" already exists in this folder.`, true);
      return;
    }
    const entry = {
      id: crypto.randomUUID(),
      name: file.name,
      kind: 'file',
      parentId,
      blob: file,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    await runFileTransaction('readwrite', (store) => store.put(entry));
    selectedEntry = entry;
    await renderFiles();
    setFilesStatus(`Imported "${file.name}".`);
  } catch (error) {
    setFilesStatus(`Could not import file: ${error.message}`, true);
    console.error('Could not import workspace file:', error);
  } finally {
    event.target.value = '';
  }
});

filesDownload.addEventListener('click', () => {
  if (!selectedEntry || selectedEntry.kind !== 'file') return;
  const fileBlob = selectedEntry.blob || new Blob(
    [selectedEntry.content || ''],
    { type: selectedEntry.mimeType || 'text/plain' }
  );
  const url = URL.createObjectURL(fileBlob);
  const download = document.createElement('a');
  download.href = url;
  download.download = selectedEntry.name;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

filesDelete.addEventListener('click', async () => {
  if (!selectedEntry) return;
  const entry = selectedEntry;
  if (!window.confirm(`Delete "${entry.name}"?`)) return;
  try {
    if (entry.kind === 'folder') {
      const children = await runFileTransaction(
        'readonly',
        (store) => store.index('parentId').getAll(entry.id)
      );
      if (children.length > 0) {
        setFilesStatus('This folder is not empty. Move or delete its contents first.', true);
        return;
      }
    }
    await runFileTransaction('readwrite', (store) => store.delete(entry.id));
    selectedEntry = null;
    await renderFiles();
    setFilesStatus(`Deleted "${entry.name}".`);
  } catch (error) {
    setFilesStatus(`Could not delete entry: ${error.message}`, true);
    console.error('Could not delete workspace entry:', error);
  }
});

function openWorkspaceHome() {
  currentPath = [workspaceRoot];
  selectedEntry = null;
  renderFiles();
}

document.querySelector('#app-list [data-app="files"]').addEventListener('click', openWorkspaceHome);
document.querySelector('.desktop-icon[data-app="files"]').addEventListener('click', openWorkspaceHome);

filesBack.addEventListener('click', () => {
  if (currentPath.length > 1) currentPath.pop();
  selectedEntry = null;
  renderFiles();
});

initializeWorkspace()
  .then(() => renderFiles())
  .catch((error) => {
    setFilesStatus(`Local storage unavailable: ${error.message}`, true);
    console.error('Could not initialize the local workspace:', error);
  });
