const { Gio } = imports.gi;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const ByteArray = imports.byteArray;

function displayVersion(version) {
    return version.replace(/\.0$/, '');
}

var Controller = class Controller {
    constructor(notify) {
        this.notify = notify;
    }

    showForLogin() {
        try {
            const target = Gio.File.new_for_path(`${Me.path}/config/release.json`);
            const [, bytes] = target.load_contents(null);
            const release = JSON.parse(ByteArray.toString(bytes));
            const body = release.notes.map((line) => `• ${line}`).join('\n');
            if (!body || body.length > 950 || !/^\d+\.\d+\.\d+$/.test(release.version)) return;
            this.process = Gio.Subprocess.new(
                [
                    '/usr/bin/python3',
                    `${Me.path}/worker/updater.py`,
                    'notes',
                    '--version',
                    release.version,
                ],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE
            );
            this.process.communicate_utf8_async(null, null, (child, response) => {
                try {
                    const [, stdout] = child.communicate_utf8_finish(response);
                    if (this.process !== child) return;
                    this.process = null;
                    if (!child.get_successful()) return;
                    const result = JSON.parse(stdout);
                    if (result.status !== 'notes') return;
                    this.notify({
                        type: 'notification',
                        category: 'release',
                        id: `release:${release.version}`,
                        title: `Pingoose ${displayVersion(release.version)} · 업데이트 노트`,
                        body,
                        refresh: true,
                        banner: result.banner === true,
                    });
                } catch (error) {
                    logError(error, 'Unable to show Pingoose release notes');
                }
            });
        } catch (error) {
            logError(error, 'Unable to read Pingoose release information');
        }
    }

    installed(release) {
        this.notify({
            type: 'notification',
            category: 'release',
            id: `release-installed:${release.version}`,
            title: `Pingoose ${displayVersion(release.version)} 설치 완료`,
            body: '새 버전을 적용하려면 GNOME 세션에서 로그아웃한 뒤 다시 로그인하세요.',
        });
    }

    destroy() {
        const process = this.process;
        this.process = null;
        process?.force_exit();
    }
};
