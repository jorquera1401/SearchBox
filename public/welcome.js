// Shows the shortcut for the user's platform. Lives outside welcome.html
// because MV3's extension CSP blocks inline scripts.

const platform = navigator.userAgentData?.platform || navigator.platform || '';

if (!/mac/i.test(platform)) {
    document.getElementById('shortcut-display').textContent = 'Ctrl + Shift + L';
}
