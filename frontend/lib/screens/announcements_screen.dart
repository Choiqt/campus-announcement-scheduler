import 'package:flutter/material.dart';

import '../format.dart';
import '../models.dart';
import '../state/session.dart';
import '../widgets/state_views.dart';
import '../widgets/status_chip.dart';
import 'announcement_detail_screen.dart';

/// Organizer: "My announcements". Approver: review queue. Admin: all items.
class AnnouncementsScreen extends StatefulWidget {
  const AnnouncementsScreen({super.key, this.initialStatus, this.intro});
  final String? initialStatus;
  final String? intro;

  @override
  State<AnnouncementsScreen> createState() => _AnnouncementsScreenState();
}

class _AnnouncementsScreenState extends State<AnnouncementsScreen> {
  static const _filters = <(String, String?)>[
    ('All', null),
    ('Pending review', 'PENDING_REVIEW'),
    ('Approved', 'APPROVED'),
    ('Published', 'PUBLISHED'),
    ('Needs action', 'NEEDS_ACTION'),
    ('Rejected', 'REJECTED'),
    ('Cancelled', 'CANCELLED'),
    ('Expired', 'EXPIRED'),
  ];

  String? _status;
  late Future<List<Announcement>> _future;

  @override
  void initState() {
    super.initState();
    _status = widget.initialStatus;
    _future = _load();
  }

  Future<List<Announcement>> _load() async {
    final s = _status;
    final json = await SessionScope.read(context).api.get('/api/announcements', query: s == null ? null : {'status': s});
    return parseItems(json, Announcement.fromJson);
  }

  void _reload() => setState(() => _future = _load());

  Future<void> _open(Announcement a) async {
    await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => AnnouncementDetailScreen(id: a.id)));
    if (mounted) _reload();
  }

  @override
  Widget build(BuildContext context) {
    final user = SessionScope.of(context).user;
    if (user == null) return const SizedBox.shrink();
    return Column(
      children: [
        if (widget.intro != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            child: MaxWidth(child: Align(alignment: Alignment.centerLeft, child: Text(widget.intro!))),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: MaxWidth(
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                for (final f in _filters)
                  ChoiceChip(
                    label: Text(f.$1),
                    selected: _status == f.$2,
                    onSelected: (_) {
                      _status = f.$2;
                      _reload();
                    },
                  ),
                IconButton(tooltip: 'Refresh', onPressed: _reload, icon: const Icon(Icons.refresh)),
              ],
            ),
          ),
        ),
        const Divider(height: 1),
        Expanded(
          child: FutureBuilder<List<Announcement>>(
            future: _future,
            builder: (context, snap) {
              if (snap.connectionState != ConnectionState.done) return const LoadingView(label: 'Loading announcements...');
              if (snap.hasError) return ErrorView(error: snap.error!, onRetry: _reload);
              final items = snap.data!;
              if (items.isEmpty) {
                return EmptyView(
                  icon: Icons.inbox,
                  title: _status == null ? 'No announcements yet' : 'Nothing with status "${humanize(_status!)}"',
                  message: user.isOrganizer ? 'Go to Slots to reserve a broadcast slot.' : null,
                );
              }
              return ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: items.length,
                separatorBuilder: (_, __) => const SizedBox(height: 8),
                itemBuilder: (context, i) => MaxWidth(child: _AnnouncementTile(a: items[i], showOrganizer: !user.isOrganizer, onTap: () => _open(items[i]))),
              );
            },
          ),
        ),
      ],
    );
  }
}

class _AnnouncementTile extends StatelessWidget {
  const _AnnouncementTile({required this.a, required this.showOrganizer, required this.onTap});
  final Announcement a;
  final bool showOrganizer;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      margin: EdgeInsets.zero,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                spacing: 8,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  StatusChip(status: a.status),
                  if (a.sensitive) const SensitiveBadge(),
                  Text('${a.channelName}  |  ${fmtDateTime(a.startsAt)}', style: theme.textTheme.bodySmall),
                ],
              ),
              const SizedBox(height: 8),
              Text(a.title, style: theme.textTheme.titleMedium),
              const SizedBox(height: 4),
              Text(a.body, maxLines: 2, overflow: TextOverflow.ellipsis),
              if (showOrganizer) ...[
                const SizedBox(height: 6),
                Text('By ${a.organizerName}${a.organization != null ? ' - ${a.organization}' : ''}', style: theme.textTheme.bodySmall),
              ],
              if (a.status == 'NEEDS_ACTION' && a.publish.lastError != null) ...[
                const SizedBox(height: 6),
                Text(a.publish.lastError!, style: TextStyle(color: theme.colorScheme.error)),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
