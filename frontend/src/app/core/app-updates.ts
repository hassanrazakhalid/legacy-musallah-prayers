import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';

const CHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * Keeps the installed app (and the TV, which stays open for weeks) on the latest build. The service
 * worker downloads a new version in the background, then the display reloads into it. The admin page
 * watches `ready` and reloads itself once there are no unsaved edits.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdates {
  private readonly sw = inject(SwUpdate);
  private readonly router = inject(Router);

  /** A newer version is downloaded and a reload will switch to it. */
  readonly ready = signal(false);

  start(): void {
    if (!this.sw.isEnabled) return;

    this.sw.versionUpdates.subscribe((event) => {
      if (event.type !== 'VERSION_READY') return;
      if (this.router.url.startsWith('/admin')) this.ready.set(true);
      else location.reload();
    });
    // The cached version can't be served any more (e.g. its files were evicted): start fresh.
    this.sw.unrecoverable.subscribe(() => location.reload());

    const check = () => this.sw.checkForUpdate().catch(() => undefined);
    setInterval(check, CHECK_EVERY_MS);
    // Phones suspend the app in the background; check when it comes back to the front.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
  }
}
