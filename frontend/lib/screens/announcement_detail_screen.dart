import 'package:flutter/material.dart';

import '../api/api_exception.dart';
import '../format.dart';
import '../models.dart';
import '../state/session.dart';
import '../validators.dart';
import '../widgets/state_views.dart';
import '../widgets/status_chip.dart';

class _Detail {
  _Detail(this.item, this.audit);
  final Announcement item;
  final List<AuditEntry> audit;
}

/// Full record, audit trail and the actions allowed for the signed-in role.
/// The UI only offers permitted actions, but the server re-checks every one.
class AnnouncementDetailScreen extends StatefulWidget {
  const AnnouncementDetailScreen({super.key, required this.id});
  final String id;

  @override
  State<AnnouncementDetailScreen> createState() => _AnnouncementDetailScreenState();
}

class _AnnouncementDetailScreenState extends State<AnnouncementDetailScreen> {
  late Future<_Detail> _future;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<_Detail> _load() async {
    final api = SessionScope.read(context).api;
    final results = await Future.wait([
      api.get('/api/announcements/${widget.id}'),
      api.get('/api/announcements/${widget.id}/audit'),
    ]);
    final item = Announcement.fromJson(Map<String, dynamic>.from(results[0]['item'] as Map));
    return _Detail(item, parseItems(results[1], AuditEntry.fromJson));
  }

  void _reload() => setState(() => _future = _load());

  Future<void> _run(String label, Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
      if (mounted) showSnack(context, label);
      _reload();
    } on ApiException catch (e) {
      if (mounted) showSnack(context, errorMessage(e), error: true);
      if (e.kind == ApiErrorKind.conflict) _reload();
    } catch (e) {
      if (mounted) showSnack(context, errorMessage(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String get _base => '/api/announcements/${widget.id}';

  Future<void> _approve(Announcement a) async {
    final note = await _textDialog(
      title: 'Approve announcement',
      label: a.sensitive ? 'Approval note (required for sensitive items)' : 'Note (optional)',
      confirm: 'Approve',
      validator: a.sensitive ? (v) => validateReason(v, min: 10) : (v) => (v ?? '').length > 300 ? 'Keep it to 300 characters or fewer.' : null,
    );
    if (note == null) return;
    await _run('Approved. The slot is now Approved and the item will be published automatically.',
        () => SessionScope.read(context).api.post('$_base/approve', body: {'note': note}));
  }

  Future<void> _reject() async {
    final reason = await _textDialog(
      title: 'Reject announcement',
      label: 'Reason shown to the organizer',
      confirm: 'Reject',
      validator: (v) => validateReason(v),
      destructive: true,
    );
    if (reason == null) return;
    await _run('Rejected. The slot is Available again.',
        () => SessionScope.read(context).api.post('$_base/reject', body: {'reason': reason}));
  }

  Future<void> _cancel() async {
    final ok = await _confirm('Cancel this announcement?', 'The slot will be released for other organizers. This cannot be undone.');
    if (!ok) return;
    await _run('Cancelled. The slot was released.', () => SessionScope.read(context).api.post('$_base/cancel'));
  }

  Future<void> _retry() async {
    await _run('Queued for another publish attempt on the next job run.', () => SessionScope.read(context).api.post('$_base/retry'));
  }

  Future<void> _tamper() async {
    final ok = await _confirm('Lab: tamper with stored ciphertext?',
        'Flips one bit of this record\'s encrypted contact details to demonstrate integrity checking. Lab environment only.');
    if (!ok) return;
    await _run('Ciphertext altered. Try "View contact" to see the safe failure.',
        () => SessionScope.read(context).api.post('/api/admin/lab/tamper/${widget.id}'));
  }

  Future<void> _viewContact() async {
    try {
      final json = await SessionScope.read(context).api.get('$_base/contact');
      final c = Map<String, dynamic>.from(json['contact'] as Map);
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          icon: const Icon(Icons.contact_mail),
          title: const Text('Contact person'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SelectableText('Email: ${c['email'] ?? '-'}'),
              const SizedBox(height: 4),
              SelectableText('Mobile: ${c['phone'] ?? '-'}'),
              const SizedBox(height: 12),
              const Text('This access was recorded in the audit trail.', style: TextStyle(fontSize: 12)),
            ],
          ),
          actions: [TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close'))],
        ),
      );
      _reload();
    } catch (e) {
      if (mounted) showSnack(context, errorMessage(e), error: true);
      _reload();
    }
  }

  Future<bool> _confirm(String title, String message) async {
    final r = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Keep')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Confirm')),
        ],
      ),
    );
    return r ?? false;
  }

  Future<String?> _textDialog({
    required String title,
    required String label,
    required String confirm,
    required String? Function(String?) validator,
    bool destructive = false,
  }) {
    final controller = TextEditingController();
    final key = GlobalKey<FormState>();
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: SizedBox(
          width: 420,
          child: Form(
            key: key,
            child: TextFormField(
              controller: controller,
              autofocus: true,
              maxLines: 3,
              maxLength: 300,
              decoration: InputDecoration(labelText: label, alignLabelWithHint: true),
              validator: validator,
            ),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Cancel')),
          FilledButton(
            style: destructive ? FilledButton.styleFrom(backgroundColor: Theme.of(ctx).colorScheme.error) : null,
            onPressed: () {
              if (key.currentState?.validate() ?? false) Navigator.of(ctx).pop(controller.text.trim());
            },
            child: Text(confirm),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Announcement'),
        actions: [IconButton(tooltip: 'Refresh', onPressed: _reload, icon: const Icon(Icons.refresh))],
      ),
      body: FutureBuilder<_Detail>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const LoadingView();
          if (snap.hasError) return ErrorView(error: snap.error!, onRetry: _reload);
          return _buildBody(context, snap.data!);
        },
      ),
    );
  }

  Widget _buildBody(BuildContext context, _Detail d) {
    final user = SessionScope.of(context).user;
    if (user == null) return const SizedBox.shrink();
    final a = d.item;
    final theme = Theme.of(context);
    final s = a.status;
    final own = a.organizerId == user.id;

    final actions = <Widget>[
      if (user.isApprover && s == 'PENDING_REVIEW') ...[
        FilledButton.icon(onPressed: _busy ? null : () => _approve(a), icon: const Icon(Icons.check), label: const Text('Approve')),
        OutlinedButton.icon(onPressed: _busy ? null : _reject, icon: const Icon(Icons.close), label: const Text('Reject')),
      ],
      if (user.isAdmin && s == 'NEEDS_ACTION')
        FilledButton.icon(onPressed: _busy ? null : _retry, icon: const Icon(Icons.replay), label: const Text('Retry publishing')),
      if ((own && (s == 'PENDING_REVIEW' || s == 'APPROVED')) || (user.isAdmin && ['PENDING_REVIEW', 'APPROVED', 'NEEDS_ACTION'].contains(s)))
        OutlinedButton.icon(onPressed: _busy ? null : _cancel, icon: const Icon(Icons.cancel), label: const Text('Cancel announcement')),
      if (user.isApprover || user.isAdmin)
        OutlinedButton.icon(onPressed: _busy ? null : _viewContact, icon: const Icon(Icons.contact_mail), label: const Text('View contact')),
    ];

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        MaxWidth(
          width: 820,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(spacing: 8, runSpacing: 4, children: [StatusChip(status: s), if (a.sensitive) const SensitiveBadge()]),
              const SizedBox(height: 12),
              Text(a.title, style: theme.textTheme.headlineSmall),
              const SizedBox(height: 8),
              SelectableText(a.body, style: theme.textTheme.bodyLarge),
              const SizedBox(height: 16),
              _InfoGrid(rows: [
                ('Channel', a.channelName),
                ('Slot', '${fmtDate(a.startsAt)}, ${fmtTime(a.startsAt)}'),
                ('Audience', humanize(a.audience)),
                ('Category', humanize(a.category)),
                ('Organizer', '${a.organizerName}${a.organization != null ? ' (${a.organization})' : ''}'),
                ('Submitted', fmtDateTime(a.createdAt)),
                if (a.review != null) ('Review', '${humanize(a.review!.decision)} by ${a.review!.byName}, ${fmtDateTime(a.review!.at)}'),
                if (a.review?.note != null) ('Review note', a.review!.note!),
                ('Publish attempts', '${a.publish.attempts} (job runs: ${a.publish.runs})'),
                if (a.publish.publishedAt != null) ('Published', fmtDateTime(a.publish.publishedAt!)),
                if (a.publish.gatewayRef != null) ('Gateway reference', a.publish.gatewayRef!),
              ]),
              if (a.publish.lastError != null) ...[
                const SizedBox(height: 12),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(color: theme.colorScheme.errorContainer, borderRadius: BorderRadius.circular(8)),
                  child: Text('Last publish problem: ${a.publish.lastError}', style: TextStyle(color: theme.colorScheme.onErrorContainer)),
                ),
              ],
              if (actions.isNotEmpty) ...[
                const SizedBox(height: 20),
                Wrap(spacing: 12, runSpacing: 12, children: actions),
              ],
              if (user.isAdmin) ...[
                const SizedBox(height: 12),
                ExpansionTile(
                  leading: const Icon(Icons.science),
                  title: const Text('Lab tools (non-production only)'),
                  childrenPadding: const EdgeInsets.only(bottom: 12),
                  children: [
                    Align(
                      alignment: Alignment.centerLeft,
                      child: OutlinedButton.icon(
                        onPressed: _busy ? null : _tamper,
                        icon: const Icon(Icons.gpp_maybe),
                        label: const Text('Tamper with stored ciphertext'),
                      ),
                    ),
                  ],
                ),
              ],
              const SizedBox(height: 24),
              Text('Audit trail', style: theme.textTheme.titleMedium),
              const SizedBox(height: 8),
              if (d.audit.isEmpty) const Text('No audit entries.'),
              for (final e in d.audit.reversed)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.history, size: 20),
                  title: Text(humanize(e.action)),
                  subtitle: Text('${fmtDateTime(e.at)} by ${e.actor}'),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

class _InfoGrid extends StatelessWidget {
  const _InfoGrid({required this.rows});
  final List<(String, String)> rows;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          children: [
            for (final r in rows)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(width: 150, child: Text(r.$1, style: theme.textTheme.labelLarge)),
                    Expanded(child: SelectableText(r.$2)),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
