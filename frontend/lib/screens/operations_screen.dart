import 'dart:convert';

import 'package:flutter/material.dart';

import '../format.dart';
import '../models.dart';
import '../state/session.dart';
import '../widgets/state_views.dart';
import '../widgets/status_chip.dart';
import 'announcement_detail_screen.dart';

class _OpsData {
  _OpsData({
    required this.ready,
    required this.gateway,
    required this.jobs,
    required this.metrics,
    required this.summary,
    required this.needsAction,
    required this.logs,
  });
  final Map<String, dynamic> ready;
  final Map<String, dynamic> gateway;
  final List<Map<String, dynamic>> jobs;
  final Map<String, dynamic> metrics;
  final Map<String, dynamic> summary;
  final List<Announcement> needsAction;
  final List<Map<String, dynamic>> logs;
}

Map<String, dynamic> _map(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _list(dynamic v) =>
    v is Map && v['items'] is List ? (v['items'] as List).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() : [];

/// Admin console: automation runs, failure injection (lab), recovery queue,
/// health/metrics, daily summary and recent structured logs.
class OperationsScreen extends StatefulWidget {
  const OperationsScreen({super.key});

  @override
  State<OperationsScreen> createState() => _OperationsScreenState();
}

class _OperationsScreenState extends State<OperationsScreen> {
  static const _modeHelp = <String, String>{
    'normal': 'Gateway accepts every valid, signed request.',
    'transient': 'First 2 attempts per item fail with 503, then succeed. Shows retry with backoff.',
    'permanent': 'Gateway rejects content with 422. No retry; item goes to Needs action for a human.',
    'timeout': 'Gateway hangs longer than the client timeout. Retries are bounded, then Needs action.',
    'slow-success': 'Gateway records the item but answers too slowly; the retry is detected as a duplicate.',
    'down': 'Gateway returns 503 for everything. Circuit breaker opens and defers remaining work.',
  };

  late Future<_OpsData> _future;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<_OpsData> _load() async {
    final api = SessionScope.read(context).api;
    final r = await Future.wait([
      api.get('/ready'),
      api.get('/api/admin/gateway'),
      api.get('/api/admin/jobs'),
      api.get('/api/admin/metrics'),
      api.get('/api/admin/summary'),
      api.get('/api/announcements', query: {'status': 'NEEDS_ACTION'}),
      api.get('/api/admin/logs', query: {'limit': '40'}),
    ]);
    return _OpsData(
      ready: _map(r[0]),
      gateway: _map(r[1]),
      jobs: _list(r[2]),
      metrics: _map(r[3]),
      summary: _map(r[4]),
      needsAction: parseItems(r[5], Announcement.fromJson),
      logs: _list(r[6]),
    );
  }

  void _reload() => setState(() => _future = _load());

  Future<void> _guard(Future<void> Function() fn) async {
    setState(() => _busy = true);
    try {
      await fn();
    } catch (e) {
      if (mounted) showSnack(context, errorMessage(e), error: true);
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        _reload();
      }
    }
  }

  Future<void> _runJob() => _guard(() async {
        final json = await SessionScope.read(context).api.post('/api/admin/jobs/run');
        final run = _map(json['run']);
        final c = _map(run['counts']);
        if (!mounted) return;
        await showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            icon: const Icon(Icons.play_arrow),
            title: Text('Job run: ${run['outcome']}'),
            content: Text(
              'Published: ${c['published']}  (recovered by retry: ${c['retriedOk']}, duplicates suppressed: ${c['duplicates']})\n'
              'Needs action: ${c['needsAction']}\n'
              'Deferred (circuit open): ${c['deferred']}\n'
              'Expired reservations: ${c['expired']}\n'
              'Gateway attempts: ${c['attempts']}\n'
              'Duration: ${run['durationMs']} ms  |  Breaker: ${run['breaker']}',
            ),
            actions: [TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('OK'))],
          ),
        );
      });

  Future<void> _setMode(String name) => _guard(() async {
        await SessionScope.read(context).api.put('/api/admin/gateway/mode', body: {'name': name, 'failCount': 2, 'delayMs': 5000});
        if (mounted) showSnack(context, 'Gateway mode set to "$name".');
      });

  Future<void> _retry(Announcement a) => _guard(() async {
        await SessionScope.read(context).api.post('/api/announcements/${a.id}/retry');
        if (mounted) showSnack(context, 'Queued "${a.title}" for the next run.');
      });

  Future<void> _resetDemo() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reset demo data?'),
        content: const Text('All announcements, notifications and audit entries are replaced with the fictional seed data. '
            'You will be signed out. Lab environment only.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Keep data')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Reset')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final session = SessionScope.read(context);
    try {
      await session.api.post('/api/admin/reset-demo');
      await session.logout(message: 'Demo data was reset. Please sign in again.');
    } catch (e) {
      if (mounted) showSnack(context, errorMessage(e), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<_OpsData>(
      future: _future,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView(label: 'Loading operations...');
        if (snap.hasError) return ErrorView(error: snap.error!, onRetry: _reload);
        final d = snap.data!;
        final theme = Theme.of(context);
        final breaker = _map(d.gateway['breaker']);
        final mode = _map(d.gateway['mode']);
        final modes = (d.gateway['modes'] is List) ? (d.gateway['modes'] as List).map((e) => e.toString()).toList() : <String>[];
        final lab = d.gateway['labControls'] == true;
        final http = _map(d.metrics['http']);
        final lat = _map(http['latencyMs']);
        final lastRun = d.jobs.isNotEmpty ? d.jobs.first : null;
        final slots = _map(d.summary['slots']);

        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            MaxWidth(
              width: 1100,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    spacing: 12,
                    runSpacing: 12,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      FilledButton.icon(
                        onPressed: _busy ? null : _runJob,
                        icon: _busy
                            ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                            : const Icon(Icons.play_arrow),
                        label: const Text('Run publish job now'),
                      ),
                      OutlinedButton.icon(onPressed: _busy ? null : _reload, icon: const Icon(Icons.refresh), label: const Text('Refresh')),
                      Text('The job also runs automatically every ${_map(d.metrics['jobs'])['intervalSeconds']} s.',
                          style: theme.textTheme.bodySmall),
                    ],
                  ),
                  const SizedBox(height: 16),
                  LayoutBuilder(builder: (context, c) {
                    final cols = (c.maxWidth / 220).floor().clamp(1, 5).toInt();
                    final w = (c.maxWidth - 12 * (cols - 1)) / cols;
                    Widget tile(String label, String value, IconData icon, {Color? color}) => SizedBox(
                          width: w,
                          child: Card(
                            margin: EdgeInsets.zero,
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Row(children: [
                                Icon(icon, color: color ?? theme.colorScheme.primary),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                    Text(label, style: theme.textTheme.labelMedium),
                                    Text(value, style: theme.textTheme.titleMedium),
                                  ]),
                                ),
                              ]),
                            ),
                          ),
                        );
                    final breakerState = (breaker['state'] ?? '?').toString();
                    return Wrap(spacing: 12, runSpacing: 12, children: [
                      tile('Readiness', (d.ready['status'] ?? '?').toString(), Icons.monitor_heart,
                          color: d.ready['status'] == 'ready' ? const Color(0xFF1B5E20) : const Color(0xFF842B00)),
                      tile('Circuit breaker', breakerState, Icons.bolt,
                          color: breakerState == 'CLOSED' ? const Color(0xFF1B5E20) : const Color(0xFF8B1A1A)),
                      tile('Gateway mode', (mode['name'] ?? 'n/a').toString(), Icons.router),
                      tile('Last job run', lastRun == null ? 'none yet' : '${lastRun['outcome']} (${lastRun['durationMs']} ms)', Icons.history),
                      tile('API latency p95', '${lat['p95'] ?? 0} ms (${http['requests'] ?? 0} req)', Icons.speed),
                    ]);
                  }),
                  const SizedBox(height: 16),
                  _Section(
                    icon: Icons.science,
                    title: 'Failure injection (lab only)',
                    child: !lab
                        ? const Text('Disabled in this environment.')
                        : Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Wrap(spacing: 8, runSpacing: 8, children: [
                                for (final m in modes)
                                  ChoiceChip(
                                    label: Text(m),
                                    selected: mode['name'] == m,
                                    onSelected: _busy ? null : (_) => _setMode(m),
                                  ),
                              ]),
                              const SizedBox(height: 8),
                              Text(_modeHelp[mode['name']] ?? '', style: theme.textTheme.bodyMedium),
                              const SizedBox(height: 4),
                              Text('Gateway stats: ${jsonEncode(d.gateway['stats'])}', style: theme.textTheme.bodySmall),
                            ],
                          ),
                  ),
                  _Section(
                    icon: Icons.report_problem,
                    title: 'Needs action (${d.needsAction.length})',
                    child: d.needsAction.isEmpty
                        ? const Text('Nothing is waiting for a human. Failed publications appear here.')
                        : Column(children: [
                            for (final a in d.needsAction)
                              ListTile(
                                contentPadding: EdgeInsets.zero,
                                leading: const Icon(Icons.report_problem, color: Color(0xFF842B00)),
                                title: Text(a.title),
                                subtitle: Text('${a.channelName}, ${fmtDateTime(a.startsAt)}\n${a.publish.lastError ?? ''}'),
                                isThreeLine: true,
                                trailing: Wrap(spacing: 4, children: [
                                  IconButton(tooltip: 'Retry publishing', onPressed: _busy ? null : () => _retry(a), icon: const Icon(Icons.replay)),
                                  IconButton(
                                    tooltip: 'Open',
                                    icon: const Icon(Icons.chevron_right),
                                    onPressed: () async {
                                      await Navigator.of(context).push<bool>(
                                          MaterialPageRoute(builder: (_) => AnnouncementDetailScreen(id: a.id)));
                                      if (mounted) _reload();
                                    },
                                  ),
                                ]),
                              ),
                          ]),
                  ),
                  _Section(
                    icon: Icons.history,
                    title: 'Recent job runs',
                    child: d.jobs.isEmpty
                        ? const Text('No runs recorded yet.')
                        : Column(children: [
                            for (final j in d.jobs.take(10))
                              _JobRow(run: j),
                          ]),
                  ),
                  _Section(
                    icon: Icons.summarize,
                    title: 'Daily summary - ${d.summary['date'] ?? ''}',
                    child: Wrap(spacing: 8, runSpacing: 8, children: [
                      StatusChip(status: 'AVAILABLE', label: 'Available: ${slots['AVAILABLE'] ?? 0}'),
                      StatusChip(status: 'RESERVED', label: 'Reserved: ${slots['RESERVED'] ?? 0}'),
                      StatusChip(status: 'APPROVED', label: 'Approved: ${slots['APPROVED'] ?? 0}'),
                      Text('Submitted today: ${d.summary['submittedThatDay'] ?? 0}'),
                      Text('Scheduled today: ${_map(d.summary['scheduledForDay'])['total'] ?? 0}'),
                    ]),
                  ),
                  Card(
                    child: ExpansionTile(
                      leading: const Icon(Icons.terminal),
                      title: const Text('Recent structured logs (redacted)'),
                      children: [
                        Container(
                          width: double.infinity,
                          constraints: const BoxConstraints(maxHeight: 360),
                          color: const Color(0xFF1E1E1E),
                          padding: const EdgeInsets.all(12),
                          child: SingleChildScrollView(
                            child: SelectableText(
                              d.logs.map((l) => jsonEncode(l)).join('\n'),
                              style: const TextStyle(fontFamily: 'monospace', fontSize: 12, color: Color(0xFFE0E0E0)),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (lab) ...[
                    const SizedBox(height: 16),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: OutlinedButton.icon(
                        onPressed: _busy ? null : _resetDemo,
                        icon: const Icon(Icons.restart_alt),
                        label: const Text('Reset demo data'),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.icon, required this.title, required this.child});
  final IconData icon;
  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: const EdgeInsets.only(bottom: 16),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Icon(icon),
              const SizedBox(width: 8),
              Expanded(child: Text(title, style: Theme.of(context).textTheme.titleMedium)),
            ]),
            const SizedBox(height: 12),
            child,
          ],
        ),
      ),
    );
  }
}

class _JobRow extends StatelessWidget {
  const _JobRow({required this.run});
  final Map<String, dynamic> run;

  @override
  Widget build(BuildContext context) {
    final c = _map(run['counts']);
    final started = DateTime.tryParse('${run['startedAt']}')?.toLocal();
    final outcome = '${run['outcome']}';
    final color = outcome == 'OK'
        ? const Color(0xFF1B5E20)
        : outcome == 'PARTIAL'
            ? const Color(0xFF842B00)
            : const Color(0xFF8B1A1A);
    return ListTile(
      dense: true,
      contentPadding: EdgeInsets.zero,
      leading: Icon(outcome == 'OK' ? Icons.check_circle : Icons.warning_amber, color: color),
      title: Text('${started != null ? fmtDateTime(started) : ''}  |  $outcome  |  ${run['trigger']} by ${run['actor']}'),
      subtitle: Text(
        'published ${c['published']}, retried-ok ${c['retriedOk']}, duplicates ${c['duplicates']}, needs action ${c['needsAction']}, '
        'deferred ${c['deferred']}, expired ${c['expired']}, attempts ${c['attempts']}  |  ${run['durationMs']} ms  |  breaker ${run['breaker']}',
      ),
    );
  }
}
