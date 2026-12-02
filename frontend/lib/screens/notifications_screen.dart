import 'package:flutter/material.dart';

import '../format.dart';
import '../models.dart';
import '../state/session.dart';
import '../widgets/state_views.dart';
import 'announcement_detail_screen.dart';

/// In-app notifications ("notify the responsible role").
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  late Future<List<AppNotification>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<List<AppNotification>> _load() async =>
      parseItems(await SessionScope.read(context).api.get('/api/notifications'), AppNotification.fromJson);

  void _reload() => setState(() => _future = _load());

  Future<void> _markAll() async {
    try {
      await SessionScope.read(context).api.post('/api/notifications/read-all');
      _reload();
    } catch (e) {
      if (mounted) showSnack(context, errorMessage(e), error: true);
    }
  }

  static IconData _icon(String type) => switch (type) {
        'APPROVED' => Icons.verified,
        'PUBLISHED' => Icons.campaign,
        'REJECTED' => Icons.block,
        'NEEDS_ACTION' || 'DELAYED' => Icons.report_problem,
        'EXPIRED' => Icons.timer_off,
        'SENSITIVE_REVIEW' => Icons.priority_high,
        'REVIEW_REQUESTED' => Icons.fact_check,
        _ => Icons.notifications,
      };

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: MaxWidth(
            child: Row(
              children: [
                const Expanded(child: Text('Newest first')),
                IconButton(tooltip: 'Refresh', onPressed: _reload, icon: const Icon(Icons.refresh)),
                TextButton.icon(onPressed: _markAll, icon: const Icon(Icons.done_all), label: const Text('Mark all read')),
              ],
            ),
          ),
        ),
        const Divider(height: 1),
        Expanded(
          child: FutureBuilder<List<AppNotification>>(
            future: _future,
            builder: (context, snap) {
              if (snap.connectionState != ConnectionState.done) return const LoadingView();
              if (snap.hasError) return ErrorView(error: snap.error!, onRetry: _reload);
              final items = snap.data!;
              if (items.isEmpty) return const EmptyView(icon: Icons.notifications_none, title: 'No notifications');
              return ListView.builder(
                padding: const EdgeInsets.symmetric(vertical: 8),
                itemCount: items.length,
                itemBuilder: (context, i) {
                  final n = items[i];
                  return MaxWidth(
                    child: ListTile(
                      leading: Icon(_icon(n.type)),
                      title: Text(n.message, style: TextStyle(fontWeight: n.read ? FontWeight.normal : FontWeight.w600)),
                      subtitle: Text('${humanize(n.type)}  |  ${fmtDateTime(n.at)}${n.read ? '' : '  |  unread'}'),
                      trailing: n.announcementId != null ? const Icon(Icons.chevron_right) : null,
                      onTap: n.announcementId == null
                          ? null
                          : () async {
                              await Navigator.of(context).push<bool>(
                                MaterialPageRoute(builder: (_) => AnnouncementDetailScreen(id: n.announcementId!)),
                              );
                              if (mounted) _reload();
                            },
                    ),
                  );
                },
              );
            },
          ),
        ),
      ],
    );
  }
}
