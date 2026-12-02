import 'package:flutter/material.dart';

import '../config.dart';
import '../models.dart';
import '../state/session.dart';
import 'announcements_screen.dart';
import 'board_screen.dart';
import 'notifications_screen.dart';
import 'operations_screen.dart';
import 'slots_screen.dart';

class _Dest {
  const _Dest(this.label, this.icon, this.builder);
  final String label;
  final IconData icon;
  final WidgetBuilder builder;
}

/// Role-based navigation. Responsive:
///   >= 1000 px : extended navigation rail with labels
///   >= 640 px  : compact navigation rail
///   <  640 px  : bottom navigation bar
class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0;

  List<_Dest> _destinations(AppUser user) {
    final slots = _Dest('Slots', Icons.calendar_month, (_) => const SlotsScreen());
    final notifications = _Dest('Notifications', Icons.notifications, (_) => const NotificationsScreen());
    final board = _Dest('Board', Icons.tv, (_) => const BoardScreen());
    switch (user.role) {
      case Roles.approver:
        return [
          _Dest('Review queue', Icons.fact_check, (_) => const AnnouncementsScreen(
                initialStatus: 'PENDING_REVIEW',
                intro: 'Announcements waiting for your decision. Sensitive items need an approval note.',
              )),
          slots,
          notifications,
          board,
        ];
      case Roles.admin:
        return [
          _Dest('Operations', Icons.admin_panel_settings, (_) => const OperationsScreen()),
          _Dest('Announcements', Icons.list_alt, (_) => const AnnouncementsScreen()),
          slots,
          notifications,
          board,
        ];
      default:
        return [
          slots,
          _Dest('My announcements', Icons.list_alt, (_) => const AnnouncementsScreen()),
          notifications,
          board,
        ];
    }
  }

  Future<void> _logout() async {
    await SessionScope.read(context).logout(message: 'You have signed out.');
  }

  @override
  Widget build(BuildContext context) {
    final user = SessionScope.of(context).user;
    if (user == null) return const SizedBox.shrink();
    final dests = _destinations(user);
    if (_index >= dests.length) _index = 0;
    final width = MediaQuery.sizeOf(context).width;
    final wide = width >= 1000;
    final medium = width >= 640;
    final page = KeyedSubtree(key: ValueKey('page-$_index'), child: dests[_index].builder(context));

    return Scaffold(
      appBar: AppBar(
        title: Text(medium ? '${AppConfig.appName} - ${dests[_index].label}' : dests[_index].label),
        actions: [
          if (medium)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Center(
                child: Text('${user.displayName}  |  ${user.role.toLowerCase()}', overflow: TextOverflow.ellipsis),
              ),
            ),
          IconButton(tooltip: 'Sign out', onPressed: _logout, icon: const Icon(Icons.logout)),
        ],
      ),
      body: medium
          ? Row(
              children: [
                NavigationRail(
                  extended: wide,
                  labelType: wide ? NavigationRailLabelType.none : NavigationRailLabelType.all,
                  selectedIndex: _index,
                  onDestinationSelected: (i) => setState(() => _index = i),
                  destinations: [
                    for (final d in dests) NavigationRailDestination(icon: Icon(d.icon), label: Text(d.label)),
                  ],
                ),
                const VerticalDivider(width: 1),
                Expanded(child: page),
              ],
            )
          : page,
      bottomNavigationBar: medium
          ? null
          : NavigationBar(
              selectedIndex: _index,
              onDestinationSelected: (i) => setState(() => _index = i),
              destinations: [for (final d in dests) NavigationDestination(icon: Icon(d.icon), label: d.label)],
            ),
    );
  }
}
