const { Gio, GLib } = imports.gi;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();

class Pingoose {
    enable() {
        const settings = ExtensionUtils.getSettings();
        const indicator = new Me.imports.ui.indicator.Indicator();
        const bridge = new Me.imports.services.workerBridge.WorkerBridge({
            acceptMessage: (message) =>
                !reset?.active || ['reset-ready', 'reset-error'].includes(message.type),
        });
        const optionsManager = new PopupMenu.PopupMenuManager(indicator);
        let visibility, settingsMenu, reset;
        const sync = () => visibility?.sync();
        const send = (command) => bridge.send(command);
        const visitProject = (project) => {
            indicator.menu.close();
            const LinkOpener = Me.imports.services?.linkOpener;
            if (LinkOpener) LinkOpener.openProject(settings, bridge, project);
            else send('project:open:' + JSON.stringify(project));
        };
        const notificationsSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.notifications',
        });
        const bannerDuration = new Me.imports.services.bannerDuration.Controller(settings);
        const scrollbars = new Me.imports.ui.autoHideScrollbars.Controller(
            indicator.menu.actor,
            settings
        );
        const layout = new Me.imports.ui.layout.LayoutManager(indicator, settings);
        const chat = new Me.imports.ui.chatPanel.ChatPanel(indicator, send);
        const services = new Me.imports.ui.servicePanel.ServicePanel(indicator, send);
        const projects = new Me.imports.ui.projectPanel.ProjectPanel(indicator, visitProject);
        const slots = new Me.imports.ui.slots.SlotManager(indicator, bridge, settings, {
            onVisibilitySync: sync,
            onRefreshState: (success, error) => settingsMenu?.slotsRefreshed(success, error),
        });
        const evaluations = new Me.imports.ui.evaluations.EvaluationManager(
            indicator,
            bridge,
            settings,
            {
                optionsManager,
                chatPanel: chat,
                onVisibilitySync: sync,
                onSaveCardState: () => notifications.saveCardState(),
            }
        );
        const calendarPrompt = new Me.imports.services.calendarPrompt.Controller();
        const calendar = new Me.imports.services.agendaCalendar.Controller(
            settings,
            () => send('agenda:refresh'),
            (done) => calendarPrompt.ask(done)
        );
        const agenda = new Me.imports.ui.agenda.AgendaManager(indicator, bridge, settings, {
            optionsManager,
            onVisibilitySync: sync,
            onSnapshot: (rows, subject) => calendar.observe(rows, subject),
        });
        const notifications = new Me.imports.ui.notifications.NotificationManager(
            indicator,
            bridge,
            settings,
            {
                notificationSettings: notificationsSettings,
                onVisibilitySync: sync,
                onUpdatePanelLabel: () => visibility?.updatePanelLabel(),
                getEvaluations: () => evaluations.evaluations,
                restoreTests: (rows) => evaluations.restoreTests(rows),
                isResetting: () => !!reset?.active,
            }
        );
        const reminders = new Me.imports.services.startReminders.Controller(settings, (message) =>
            notifications.onNotificationMessage(message)
        );
        const clock = new Me.imports.services.alarmTimer.Controller((message) =>
            notifications.onNotificationMessage(message)
        );
        const alarmPanel = new Me.imports.ui.alarmTimer.Panel(indicator, clock);
        visibility = new Me.imports.ui.visibility.VisibilityManager(indicator, settings, {
            chatPanel: chat,
            servicePanel: services,
            projectPanel: projects,
            alarmPanel,
            layoutManager: layout,
            getEvaluations: () => evaluations.evaluations,
            getAgenda: () => agenda.agenda,
            getNotifications: () => notifications.notifications,
            getUnreadIds: () => notifications.unreadIds,
            getSlotsExpanded: () => slots.slotsExpanded,
            isRefreshing: () => !!settingsMenu?.pending,
        });
        const maintenance = new Me.imports.ui.maintenance.Controller(indicator, sync, () =>
            send('refresh')
        );
        const clear = () => {
            projects.reset();
            alarmPanel.close();
            chat.reset();
            slots.clear();
            calendar.clear();
            agenda.clear();
            evaluations.clear();
            notifications.clear(!reset?.active);
            indicator.resetProfile();
        };
        const releaseNotes = new Me.imports.services.releaseNotes.Controller((message) =>
            notifications.onNotificationMessage(message)
        );
        const updater = new Me.imports.services.updater.Updater(settings, (commit) => {
            if (commit.version) {
                releaseNotes.installed(commit);
                return;
            }
            Me.imports.models.updateCards.bodies(commit).forEach((body, index) =>
                notifications.onNotificationMessage({
                    type: 'notification',
                    category: 'update',
                    id: `update:${commit.sha}:${index}`,
                    body,
                })
            );
        });
        reset = new Me.imports.services.reset.Controller(bridge, settings, {
            updater,
            clear,
            prepare: () => {
                indicator.menu.close();
                services.close();
                for (const process of services.previews || []) process.force_exit();
                notifications.resetPresentation();
            },
            refresh: () => {
                clock.reload();
                alarmPanel.tick(Date.now());
                services.render();
                settingsMenu.refreshAppearance();
            },
        });
        settingsMenu = new Me.imports.ui.settings.Controller(indicator, bridge, settings, {
            slots,
            agenda,
            evaluations,
            notifications,
            chat,
            services,
            projects,
            visibility,
            layout,
            reset,
            maintenance,
            optionsManager,
        });
        const tickReminders = () => {
            if (!indicator.loginOnly && !maintenance.active && !reset.active)
                reminders.tick(evaluations.evaluations, agenda.agendaAll);
        };
        const session = new Me.imports.services.session.Controller(bridge, indicator, {
            maintenance,
            onClear: clear,
            isResetting: () => reset.active,
            onAuthenticated: (changed) => {
                if (changed) {
                    notifications.restoreCardState();
                    notifications.renderCards();
                    evaluations.renderEvaluations();
                }
                slots.pollSlotsIfDue();
                tickReminders();
            },
        });
        this._listeners = [
            bridge.on('favorite-clusters', (message) => chat.completeClusters(message)),
            bridge.on('chat-lookup', (message) => chat.completeLookup(message)),
        ];
        indicator.onLogin = () => send('login');
        indicator.onProjectOpen = (project) => {
            if (project.slug !== '__my_projects__' && settings.get_boolean('project-open-direct'))
                visitProject(project);
            else projects.open(project);
        };
        indicator.onCountChanged = () => visibility.updatePanelLabel();
        chat.onAvailabilityChanged = () => evaluations.renderEvaluations();
        Main.panel.addToStatusArea(Me.uuid, indicator);
        const shortcut = new Me.imports.services.panelShortcut.Binding(settings, () =>
            indicator.menu.toggle()
        );
        const sessionHook = new Me.imports.services.systemSessionHook.SystemSessionHook(
            (command, callback) => slots.sessionSlotRequest(command, callback),
            () => bridge.isRunning && !indicator.loginOnly,
            () => settings.get_boolean('warn-open-slots-on-logout'),
            () => evaluations.evaluations
        );
        sessionHook.enable();
        this._sessionHook = sessionHook;
        this._timers = [
            GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
                indicator.refreshLogtimeTitle();
                if (indicator.lastProfile) indicator.updateProfile(indicator.lastProfile);
                return GLib.SOURCE_CONTINUE;
            }),
            GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                evaluations.renderEvaluations();
                agenda.updateAgendaTimes();
                slots.pollSlotsIfDue();
                tickReminders();
                if (!reset.active) {
                    const now = Date.now();
                    clock.tick(now);
                    alarmPanel.tick(now);
                }
                return GLib.SOURCE_CONTINUE;
            }),
        ];
        // Stop producers first; dispose views before the actors they reference.
        this._components = [
            session,
            reset,
            updater,
            releaseNotes,
            settingsMenu,
            calendarPrompt,
            calendar,
            maintenance,
            shortcut,
            scrollbars,
            bannerDuration,
            projects,
            alarmPanel,
            services,
            chat,
            notifications,
            agenda,
            evaluations,
            slots,
            layout,
            bridge,
            indicator,
        ];
        notifications.restoreCardState();
        alarmPanel.tick(Date.now());
        notifications.renderCards();
        evaluations.renderEvaluations();
        bridge.start();
        reset.request();
        if (!reset.active) releaseNotes.showForVersion();
    }

    disable() {
        for (const timer of this._timers || []) GLib.source_remove(timer);
        this._timers = [];
        this._sessionHook?.disable();
        this._sessionHook = null;
        for (const unsubscribe of this._listeners || []) unsubscribe();
        this._listeners = [];
        for (const component of this._components || []) component.destroy();
        this._components = [];
    }
}

function init() {
    return new Pingoose();
}
