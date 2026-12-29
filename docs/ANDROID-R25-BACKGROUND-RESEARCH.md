# R25: background research (test build)
Historical release: the experimental research feature was removed in R27.

The Android installation now starts user-requested local research in a
non-exported foreground service, not an Activity-bound Worker. The service
owns a restricted local WebView hosting the same JS research worker, with
renderer priority important and a partial wake lock released on every exit.
There is no new draughts engine, network service, overlay, or INTERNET permission.
The service is not stopped on ordinary removal of the Activity task.
The web version retains the normal worker-based implementation.

The progress notification uses one low-priority channel and updates no
more often than every four seconds. It shows time, percentage and confirmed
positions; it has a Pause action and opens the app when tapped. Completion
or error leaves the final notification. Android 13+ notification permission
is requested on first explicit research start. If refused or channel disabled,
the job can run but notification visibility is governed by Android.

The foreground service subtype is `specialUse`: user-initiated, bounded,
offline draughts computation. See [Android service types](https://developer.android.com/develop/background-work/services/fgs/service-types#special-use),
[foreground service background work](https://developer.android.com/develop/background-work/services),
and [user-initiated stopping](https://developer.android.com/develop/background-work/services/fgs/handle-user-stopping).
Android may still terminate the process (force-stop, Task Manager Stop,
resource pressure, OEM battery policies). It is not an unstoppable task.
A persisted job marker distinguishes an interrupted job; resume uses the
last IndexedDB checkpoint, normally saved every three seconds. A renderer
failure attempts one recovery, then reports a resumable error. No
BOOT_COMPLETED or automatic restart after user force-stop.

Research is independent of ordinary engine preferences. Time limit 5/15/30
minutes per explicitly started job, pause retains the same target and
per-job progress origin; a later research run continues the knowledge with
a fresh budget. Active elapsed time includes checkpoint/report overhead;
setup/loading time is separate. MessageChannel yields to control events
instead of nested background timers. Horizon increases from 6 through 126
plies (native stack safety maximum; no artificial 52-ply ceiling). Working
memory and proof graph safety limits remain; a completely solved job or an
exhausted pinned graph may stop early. Nothing changes ordinary R23/R24
grade settings or RDG evaluation.

Verification: Java compiled against API 35, Android package and service
manifest checked. Browser simulation uses two distinct pages and a mock
native bridge, closes the Activity-equivalent page, confirms research
progress continues on the host, pauses, checks durable remaining budget
and reopens the UI without a duplicate start. This is **not** a physical
Android service / Doze / notification test. User acceptance: allow
notifications; start 5 min research; press Home and turn off display;
confirm progress notification; remove app from recent tasks; verify
progress; pause via notification; reopen app and resume. Check completion,
denied permission, and no remaining service/wake lock after stop.
