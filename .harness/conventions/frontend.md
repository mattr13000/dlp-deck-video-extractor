# Frontend

Group screens by feature. Keep rendering, view state, data and network access distinct using the framework's idioms. Keep business rules testable outside the UI.

Extract a complex control into the parent screen's components folder. Move it to shared components when another screen needs it. Check existing controls first. Expose a small set of meaningful parameters and states. Keep colors, spacing, typography and motion consistent through design tokens.

For example, a booking card can live under `Bookings/components/`. A button used by both Bookings and Profile belongs in the shared controls. A screen can use a view model, hook or store to handle pending and error states. The network service owns request details.

Check relevant loading, empty, error, success and disabled states. Consider keyboard access, focus, long text and the project's target devices.
