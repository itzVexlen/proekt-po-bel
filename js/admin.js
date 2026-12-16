const categories = {
    sport: 'Спорт',
    science: 'Наука и открития',
    'young-scientists': 'Младите учени',
    'school-life': 'Училищен живот',
    achievements: 'Нашите успехи',
    creative: 'Творчески път'
};
const adminPassword = '244466666';
const githubRepository = 'itzVexlen/proekt-po-bel';
const githubBranch = 'main';
const githubContentRoot = 'js/content';
const authPanel = document.getElementById('auth-panel');
const authForm = document.getElementById('auth-form');
const workspace = document.getElementById('admin-workspace');
const authMessage = document.getElementById('auth-message');
let content = normalizeContent(window.siteContent || {});
let selectedPostImages = [];
let githubToken = '';
const remoteIndexes = {
    posts: { entries: [], sha: null },
    team: { entries: [], sha: null }
};
const remoteFiles = { posts: new Map(), team: new Map() };
let githubConnected = false;
let saveInProgress = false;

function normalizeContent(source) {
    return {
        posts: Array.isArray(source.posts) ? source.posts : [],
        team: Array.isArray(source.team) ? source.team.map(member => ({
            id: member.id,
            name: member.name,
            role: member.role,
            description: member.description || ''
        })) : []
    };
}

async function saveEntry(type, entry, message) {
    const status = document.getElementById('save-message');
    if (!githubConnected || !githubToken) {
        status.textContent = 'Свържи се с GitHub и зареди данните преди да записваш.';
        document.getElementById('github-token').focus();
        return false;
    }

    if (saveInProgress) return false;
    saveInProgress = true;
    status.textContent = 'Записване като commit в GitHub…';
    try {
        const previous = remoteFiles[type].get(String(entry.id));
        const name = type === 'posts' ? entry.title : entry.name;
        const path = previous ? previous.path : `${githubContentRoot}/${type}/${slugify(name)}-${entry.id}.json`;
        const fileResult = await putGitHubJson(path, entry, previous && previous.sha, message);
        remoteFiles[type].set(String(entry.id), { path, sha: fileResult.content.sha });

        const entries = remoteIndexes[type].entries.filter(item => String(item.id) !== String(entry.id));
        entries.unshift({ id: entry.id, path });
        const indexResult = await putGitHubJson(`${githubContentRoot}/${type}/index.json`, entries, remoteIndexes[type].sha, `Update ${type} index`);
        remoteIndexes[type] = { entries, sha: indexResult.content.sha };
        content[type] = [entry, ...content[type].filter(item => String(item.id) !== String(entry.id))];
        renderLists();
        status.textContent = `Записано в GitHub: ${path}. GitHub Pages ще обнови сайта след кратко изчакване.`;
        return true;
    } catch (error) {
        status.textContent = error.message || 'Неуспешна връзка с GitHub.';
        return false;
    } finally {
        saveInProgress = false;
    }
}

async function deleteEntry(type, id, message) {
    const status = document.getElementById('save-message');
    if (!githubConnected || !githubToken) {
        status.textContent = 'Свържи се с GitHub преди да изтриваш.';
        return false;
    }
    if (saveInProgress) return false;

    const file = remoteFiles[type].get(String(id));
    if (!file) {
        status.textContent = 'Не намерих JSON файла в GitHub. Свържи се отново и опитай пак.';
        return false;
    }

    saveInProgress = true;
    status.textContent = 'Изтриване от GitHub…';
    try {
        const response = await fetch(githubContentsUrl(file.path), {
            method: 'DELETE',
            headers: { ...githubHeaders(githubToken), 'Content-Type': 'application/json' },
            body: JSON.stringify({ message, sha: file.sha, branch: githubBranch })
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.message || `GitHub не изтри файла (HTTP ${response.status}).`);
        }
        remoteFiles[type].delete(String(id));
        const entries = remoteIndexes[type].entries.filter(item => String(item.id) !== String(id));
        const indexResult = await putGitHubJson(`${githubContentRoot}/${type}/index.json`, entries, remoteIndexes[type].sha, `Update ${type} index`);
        remoteIndexes[type] = { entries, sha: indexResult.content.sha };
        content[type] = content[type].filter(item => String(item.id) !== String(id));
        renderLists();
        status.textContent = 'Изтрито от GitHub; сайтът ще се обнови след публикуването от Pages.';
        return true;
    } catch (error) {
        status.textContent = error.message || 'Неуспешна връзка с GitHub.';
        return false;
    } finally {
        saveInProgress = false;
    }
}

function unlock() {
    authPanel.hidden = true;
    workspace.hidden = false;
    document.getElementById('lock-button').hidden = false;
    renderLists();
}

function initializeAuth() {
    document.getElementById('auth-title').textContent = 'Вход за редактори';
    document.getElementById('auth-description').textContent = 'Въведи паролата, за да управляваш съдържанието.';
    document.getElementById('auth-submit').textContent = 'Отключи редактора';

    authForm.addEventListener('submit', event => {
        event.preventDefault();
        const password = document.getElementById('admin-password').value;
        if (password !== adminPassword) {
            authMessage.textContent = 'Паролата е неправилна.';
            return;
        }
        unlock();
    });
}

function readPostImages(input, messageElement) {
    const files = Array.from(input.files || []);
    if (!files.length) return;
    const remainingSlots = 5 - selectedPostImages.length;
    if (remainingSlots <= 0) {
        messageElement.textContent = 'Можеш да добавиш най-много 5 снимки.';
        input.value = '';
        return;
    }

    const validFiles = files.filter(file => {
        if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
            messageElement.textContent = 'Избери само PNG, JPEG, WebP или GIF изображения.';
            return false;
        }
        if (file.size > 2 * 1024 * 1024) {
            messageElement.textContent = 'Всяка снимка трябва да е до 2 MB.';
            return false;
        }
        return true;
    }).slice(0, remainingSlots);

    if (files.length > remainingSlots) {
        messageElement.textContent = 'Можеш да добавиш най-много 5 снимки.';
    }

    Promise.all(validFiles.map(file => new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
    }))).then(images => {
        selectedPostImages = [...selectedPostImages, ...images.filter(Boolean)].slice(0, 5);
        setPostImagePreview();
        if (messageElement.textContent.indexOf('до 2 MB') === -1 &&
            messageElement.textContent.indexOf('само PNG') === -1) {
            messageElement.textContent = '';
        }
    });
    input.value = '';
}

function setPostImagePreview() {
    setPreview('post-image-preview', selectedPostImages);
}

function setPreview(elementId, sources) {
    const container = document.getElementById(elementId);
    const sourceList = Array.isArray(sources) ? sources : (sources ? [sources] : []);
    if (!sourceList.length) {
        container.hidden = true;
        container.replaceChildren();
        return;
    }
    container.innerHTML = sourceList.map((source, index) => `
        <div class="image-preview-item">
            <img src="${source}" alt="Преглед на избрана снимка ${index + 1}">
            <button type="button" class="small-button" data-remove-post-image="${index}" aria-label="Премахни снимка ${index + 1}">Премахни</button>
        </div>
    `).join('');
    container.hidden = false;
}

function getPostImages(post) {
    if (Array.isArray(post && post.images)) return post.images.filter(Boolean).slice(0, 5);
    return post && post.image ? [post.image] : [];
}

function renderLists() {
    document.getElementById('post-count').textContent = `${content.posts.length} общо`;
    document.getElementById('team-count').textContent = `${content.team.length} общо`;
    document.getElementById('post-list').innerHTML = content.posts.length ? content.posts.map(post => `
        <article class="admin-list-item"><div><h4>${escapeHtml(post.title)}</h4><p>${escapeHtml(categories[post.category] || post.categoryName || '')} · ${escapeHtml(post.date || '')}</p></div><div class="item-actions"><button class="small-button" data-edit-post="${post.id}" type="button">Редактирай</button><button class="small-button danger-button" data-delete-post="${post.id}" type="button">Изтрий</button></div></article>
    `).join('') : '<p class="form-note">Няма записани статии.</p>';
    document.getElementById('team-list').innerHTML = content.team.length ? content.team.map(member => `
        <article class="admin-list-item"><div><h4>${escapeHtml(member.name)}</h4><p>${escapeHtml(member.role)}</p></div><div class="item-actions"><button class="small-button" data-edit-team="${member.id}" type="button">Редактирай</button><button class="small-button danger-button" data-delete-team="${member.id}" type="button">Изтрий</button></div></article>
    `).join('') : '<p class="form-note">Няма добавени членове.</p>';
}

function escapeHtml(value) {
    const node = document.createElement('span');
    node.textContent = String(value || '');
    return node.innerHTML;
}

function clearPostForm() {
    document.getElementById('post-form').reset();
    document.getElementById('post-id').value = '';
    document.getElementById('post-date').value = new Date().toISOString().slice(0, 10);
    document.getElementById('post-form-title').textContent = 'Нова статия';
    document.getElementById('cancel-post-edit').hidden = true;
    document.getElementById('remove-post-image').checked = false;
    selectedPostImages = [];
    setPostImagePreview();
}

function clearTeamForm() {
    document.getElementById('team-form').reset();
    document.getElementById('team-id').value = '';
    document.getElementById('team-form-title').textContent = 'Добави член на екипа';
    document.getElementById('cancel-team-edit').hidden = true;
}

document.getElementById('post-date').value = new Date().toISOString().slice(0, 10);
document.getElementById('post-image').addEventListener('change', event =>
    readPostImages(event.target, document.getElementById('post-message')));
document.getElementById('post-image-preview').addEventListener('click', event => {
    const index = event.target.dataset.removePostImage;
    if (index === undefined) return;
    selectedPostImages.splice(Number(index), 1);
    setPostImagePreview();
});
document.getElementById('post-form').addEventListener('submit', async event => {
    event.preventDefault();
    const idValue = document.getElementById('post-id').value;
    const previous = content.posts.find(post => String(post.id) === idValue);
    const category = document.getElementById('post-category').value;
    const post = {
        id: previous ? previous.id : Date.now(),
        title: document.getElementById('post-title').value.trim(),
        category,
        categoryName: categories[category],
        excerpt: document.getElementById('post-excerpt').value.trim(),
        content: document.getElementById('post-content').value.trim(),
        date: document.getElementById('post-date').value,
        author: document.getElementById('post-author').value.trim(),
        images: document.getElementById('remove-post-image').checked ? [] : selectedPostImages.slice(0, 5),
        image: document.getElementById('remove-post-image').checked ? '' : (selectedPostImages[0] || ''),
        imageCaption: document.getElementById('post-image-caption').value.trim(),
        imageAlt: document.getElementById('post-title').value.trim()
    };
    const saved = await saveEntry('posts', post, previous ? `Update post: ${post.title}` : `Add post: ${post.title}`);
    if (saved) clearPostForm();
});

document.getElementById('team-form').addEventListener('submit', async event => {
    event.preventDefault();
    const idValue = document.getElementById('team-id').value;
    const previous = content.team.find(member => String(member.id) === idValue);
    const member = {
        id: previous ? previous.id : Date.now(),
        name: document.getElementById('team-name').value.trim(),
        role: document.getElementById('team-role').value.trim(),
        description: document.getElementById('team-description').value.trim()
    };
    const saved = await saveEntry('team', member, previous ? `Update team member: ${member.name}` : `Add team member: ${member.name}`);
    if (saved) clearTeamForm();
});

document.getElementById('post-list').addEventListener('click', async event => {
    const editId = event.target.dataset.editPost;
    const deleteId = event.target.dataset.deletePost;
    if (editId) {
        const post = content.posts.find(item => String(item.id) === editId);
        if (!post) return;
        document.getElementById('post-id').value = post.id;
        document.getElementById('post-title').value = post.title;
        document.getElementById('post-category').value = post.category;
        document.getElementById('post-date').value = post.date;
        document.getElementById('post-author').value = post.author || '';
        document.getElementById('post-excerpt').value = post.excerpt;
        document.getElementById('post-content').value = post.content;
        document.getElementById('post-image-caption').value = post.imageCaption || '';
        selectedPostImages = getPostImages(post);
        setPostImagePreview();
        document.getElementById('post-form-title').textContent = 'Редактирай статия';
        document.getElementById('cancel-post-edit').hidden = false;
        document.getElementById('post-form').scrollIntoView({ behavior: 'smooth' });
    }
    if (deleteId && confirm('Да изтрия ли тази статия?')) {
        await deleteEntry('posts', deleteId, 'Delete newspaper post');
    }
});

document.getElementById('team-list').addEventListener('click', async event => {
    const editId = event.target.dataset.editTeam;
    const deleteId = event.target.dataset.deleteTeam;
    if (editId) {
        const member = content.team.find(item => String(item.id) === editId);
        if (!member) return;
        document.getElementById('team-id').value = member.id;
        document.getElementById('team-name').value = member.name;
        document.getElementById('team-role').value = member.role;
        document.getElementById('team-description').value = member.description || '';
        document.getElementById('team-form-title').textContent = 'Редактирай член на екипа';
        document.getElementById('cancel-team-edit').hidden = false;
        document.getElementById('team-form').scrollIntoView({ behavior: 'smooth' });
    }
    if (deleteId && confirm('Да изтрия ли този член на екипа?')) {
        await deleteEntry('team', deleteId, 'Delete newspaper team member');
    }
});

document.getElementById('cancel-post-edit').addEventListener('click', clearPostForm);
document.getElementById('cancel-team-edit').addEventListener('click', clearTeamForm);
document.getElementById('lock-button').addEventListener('click', () => {
    window.location.reload();
});

function githubHeaders(token) {
    return {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28'
    };
}

function githubContentsUrl(path) {
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    return `https://api.github.com/repos/${githubRepository}/contents/${encodedPath}`;
}

function slugify(value) {
    return String(value || 'entry').toLocaleLowerCase().trim()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-|-$/g, '') || 'entry';
}

function decodeGitHubContent(encoded) {
    const binary = atob(encoded.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(binary, character => character.charCodeAt(0)));
}

async function readGitHubJson(path, allowMissing = true) {
    const url = `${githubContentsUrl(path)}?ref=${githubBranch}`;
    const response = await fetch(url, {
        headers: githubHeaders(githubToken),
        cache: 'no-store'
    });
    if (response.status === 404 && allowMissing) return { value: [], sha: null };
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message || `GitHub не успя да прочете ${path} (HTTP ${response.status}).`);
    }
    let file;
    try {
        file = await response.json();
    } catch {
        throw new Error(`GitHub върна невалиден отговор при четене на ${path} (HTTP ${response.status}).`);
    }
    if (!file) {
        throw new Error(`GitHub не върна съдържанието на ${path}.`);
    }
    let content;
    if (file.encoding === 'none' || typeof file.content !== 'string' || !file.content) {
        const rawResponse = await fetch(url, {
            headers: { ...githubHeaders(githubToken), Accept: 'application/vnd.github.raw+json' },
            cache: 'no-store'
        });
        if (!rawResponse.ok) {
            const error = await rawResponse.json().catch(() => ({}));
            throw new Error(error.message || `GitHub не успя да прочете ${path} (HTTP ${rawResponse.status}).`);
        }
        content = await rawResponse.text();
    } else {
        try {
            content = decodeGitHubContent(file.content);
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            throw new Error(`Неуспешно декодиране на ${path} от GitHub: ${detail}`);
        }
    }
    try {
        return { value: JSON.parse(content), sha: file.sha };
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Файлът ${path} в GitHub съдържа невалиден JSON: ${detail}`);
    }
}

async function putGitHubJson(path, value, sha, message) {
    const bytes = new TextEncoder().encode(`${JSON.stringify(value, null, 4)}\n`);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    const body = { message, content: btoa(binary), branch: githubBranch };
    if (sha) body.sha = sha;
    const response = await fetch(githubContentsUrl(path), {
        method: 'PUT',
        headers: { ...githubHeaders(githubToken), 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(response.status === 409 || response.status === 422
            ? 'GitHub има по-нова промяна. Свържи се отново и опитай пак.'
            : error.message || `GitHub не записа ${path} (HTTP ${response.status}).`);
    }
    return response.json();
}

document.getElementById('connect-github-button').addEventListener('click', connectToGitHub);

async function connectToGitHub() {
    const tokenInput = document.getElementById('github-token');
    const token = tokenInput.value.trim();
    const connectButton = document.getElementById('connect-github-button');
    const status = document.getElementById('save-message');
    if (!token) {
        status.textContent = 'Постави GitHub token, за да заредиш съдържанието от repository.';
        tokenInput.focus();
        return;
    }

    connectButton.disabled = true;
    status.textContent = 'Зареждане на последното съдържание от GitHub…';
    githubToken = token;
    try {
        const kinds = ['posts', 'team'];
        const loaded = await Promise.all(kinds.map(async type => {
            const index = await readGitHubJson(`${githubContentRoot}/${type}/index.json`);
            const entries = Array.isArray(index.value) ? index.value : [];
            const files = await Promise.all(entries.map(async reference => {
                const result = await readGitHubJson(reference.path, false);
                remoteFiles[type].set(String(result.value.id), { path: reference.path, sha: result.sha });
                return result.value;
            }));
            remoteIndexes[type] = { entries, sha: index.sha };
            return [type, files];
        }));

        content = normalizeContent(Object.fromEntries(loaded));
        githubConnected = true;
        window.siteContent = content;
        renderLists();
        status.textContent = 'Свързано. Данните са заредени от GitHub; всеки запис създава JSON файл и commit.';
    } catch (error) {
        githubConnected = false;
        githubToken = '';
        status.textContent = error.message || 'Неуспешна връзка с GitHub. Провери token-а и интернет връзката.';
    } finally {
        connectButton.disabled = false;
    }
}
document.getElementById('backup-button').addEventListener('click', () => {
    downloadFile('newspaper-content.json', JSON.stringify(content, null, 2), 'application/json');
});
document.getElementById('import-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
        const imported = JSON.parse(await file.text());
        if (!Array.isArray(imported.posts) || !Array.isArray(imported.team)) throw new Error('Invalid content');
        for (const post of imported.posts) {
            if (!await saveEntry('posts', post, `Import post: ${post.title}`)) return;
        }
        for (const member of imported.team) {
            if (!await saveEntry('team', member, `Import team member: ${member.name}`)) return;
        }
        document.getElementById('save-message').textContent = 'JSON записите са публикувани в GitHub.';
    } catch {
        document.getElementById('save-message').textContent = 'Файлът не е валиден JSON архив на съдържанието.';
    }
    event.target.value = '';
});

function downloadFile(filename, contents, mimeType) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([contents], { type: `${mimeType};charset=utf-8` }));
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
}

initializeAuth();
