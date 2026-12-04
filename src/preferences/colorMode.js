const { Adw } = imports.gi;

function attach(widget, settings) {
    let manager = null;
    let previous;
    let signal = 0;
    const sync = () => {
        const mode = settings.get_string('theme');
        manager.set_color_scheme(
            mode === 'light'
                ? Adw.ColorScheme.FORCE_LIGHT
                : mode === 'dark'
                  ? Adw.ColorScheme.FORCE_DARK
                  : previous
        );
    };
    widget.connect('map', () => {
        if (manager) return;
        manager = Adw.StyleManager.get_for_display(widget.get_display());
        previous = manager.get_color_scheme();
        signal = settings.connect('changed::theme', sync);
        sync();
    });
    widget.connect('unmap', () => {
        if (!manager) return;
        settings.disconnect(signal);
        manager.set_color_scheme(previous);
        manager = null;
        signal = 0;
    });
}
