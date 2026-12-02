import 'package:flutter/material.dart';

import '../format.dart';
import '../models.dart';
import '../state/session.dart';
import '../widgets/state_views.dart';

/// Public "display board": what the campus displays received from the gateway.
/// Uses the unauthenticated /api/board endpoint, which exposes no personal data.
class BoardScreen extends StatefulWidget {
  const BoardScreen({super.key, this.standalone = false});
  final bool standalone;

  @override
  State<BoardScreen> createState() => _BoardScreenState();
}

class _BoardScreenState extends State<BoardScreen> {
  late Future<List<BoardItem>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<List<BoardItem>> _load() async {
    final json = await SessionScope.read(context).api.get('/api/board');
    return parseItems(json, BoardItem.fromJson);
  }

  void _reload() => setState(() => _future = _load());

  @override
  Widget build(BuildContext context) {
    final body = RefreshIndicator(
      onRefresh: () async => _reload(),
      child: FutureBuilder<List<BoardItem>>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const LoadingView(label: 'Loading board...');
          if (snap.hasError) return ErrorView(error: snap.error!, onRetry: _reload);
          final items = snap.data!;
          if (items.isEmpty) {
            return EmptyView(
              icon: Icons.tv,
              title: 'Nothing on the board yet',
              message: 'Approved announcements appear here after the automation job publishes them.',
              action: OutlinedButton.icon(onPressed: _reload, icon: const Icon(Icons.refresh), label: const Text('Refresh')),
            );
          }
          return ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: items.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (context, i) {
              final it = items[i];
              final theme = Theme.of(context);
              return MaxWidth(
                width: 820,
                child: Card(
                  color: theme.colorScheme.primaryContainer,
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${it.channelName}  |  ${fmtDateTime(it.startsAt)}  |  ${humanize(it.audience)}',
                            style: theme.textTheme.labelMedium?.copyWith(color: theme.colorScheme.onPrimaryContainer)),
                        const SizedBox(height: 8),
                        Text(it.title,
                            style: theme.textTheme.headlineSmall?.copyWith(color: theme.colorScheme.onPrimaryContainer)),
                        const SizedBox(height: 8),
                        Text(it.body,
                            style: theme.textTheme.bodyLarge?.copyWith(color: theme.colorScheme.onPrimaryContainer)),
                      ],
                    ),
                  ),
                ),
              );
            },
          );
        },
      ),
    );
    if (!widget.standalone) return body;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Public announcement board'),
        actions: [IconButton(tooltip: 'Refresh', onPressed: _reload, icon: const Icon(Icons.refresh))],
      ),
      body: body,
    );
  }
}
