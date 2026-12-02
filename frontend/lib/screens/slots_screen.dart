import 'package:flutter/material.dart';

import '../format.dart';
import '../models.dart';
import '../state/session.dart';
import '../widgets/state_views.dart';
import '../widgets/status_chip.dart';
import 'announcement_detail_screen.dart';
import 'announcement_form_screen.dart';

class _SlotData {
  _SlotData(this.slots, this.minLeadHours);
  final List<Slot> slots;
  final int minLeadHours;
}

/// Browse broadcast slots by day and channel. Slots are Available / Reserved / Approved.
/// Organizers reserve an Available slot by submitting an announcement for it.
class SlotsScreen extends StatefulWidget {
  const SlotsScreen({super.key});

  @override
  State<SlotsScreen> createState() => _SlotsScreenState();
}

class _SlotsScreenState extends State<SlotsScreen> {
  static const int _daysAhead = 14;
  DateTime _date = dateOnly(DateTime.now()).add(const Duration(days: 1));
  String? _channelId;
  List<Channel> _channels = [];
  late Future<_SlotData> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<_SlotData> _load() async {
    final api = SessionScope.read(context).api;
    if (_channels.isEmpty) {
      _channels = parseItems(await api.get('/api/channels'), Channel.fromJson);
    }
    final query = <String, String>{'date': isoDate(_date)};
    final ch = _channelId;
    if (ch != null) query['channelId'] = ch;
    final json = await api.get('/api/slots', query: query);
    final lead = json is Map && json['minLeadHours'] is int ? json['minLeadHours'] as int : 2;
    return _SlotData(parseItems(json, Slot.fromJson), lead);
  }

  void _reload() => setState(() => _future = _load());

  void _shiftDay(int delta) {
    final today = dateOnly(DateTime.now());
    final next = _date.add(Duration(days: delta));
    if (next.isBefore(today) || next.isAfter(today.add(const Duration(days: _daysAhead)))) return;
    _date = next;
    _reload();
  }

  Future<void> _pickDate() async {
    final today = dateOnly(DateTime.now());
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: today,
      lastDate: today.add(const Duration(days: _daysAhead)),
      helpText: 'Choose broadcast date',
    );
    if (picked != null) {
      _date = dateOnly(picked);
      _reload();
    }
  }

  Channel _channelOf(String id) => _channels.firstWhere(
        (c) => c.id == id,
        orElse: () => Channel(id: id, name: id, description: '', maxChars: 1000),
      );

  Future<void> _reserve(Slot slot) async {
    final created = await Navigator.of(context).push<Announcement>(
      MaterialPageRoute(builder: (_) => AnnouncementFormScreen(slot: slot, channel: _channelOf(slot.channelId))),
    );
    if (!mounted) return;
    if (created != null) {
      showSnack(context, 'Submitted "${created.title}". The slot is reserved and waiting for approval.');
    }
    _reload();
  }

  Future<void> _open(String announcementId) async {
    await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => AnnouncementDetailScreen(id: announcementId)),
    );
    if (mounted) _reload();
  }

  @override
  Widget build(BuildContext context) {
    final user = SessionScope.of(context).user;
    if (user == null) return const SizedBox.shrink();
    final today = dateOnly(DateTime.now());
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              IconButton(
                tooltip: 'Previous day',
                onPressed: _date.isAfter(today) ? () => _shiftDay(-1) : null,
                icon: const Icon(Icons.chevron_left),
              ),
              OutlinedButton.icon(
                onPressed: _pickDate,
                icon: const Icon(Icons.calendar_month),
                label: Text(fmtDate(_date)),
              ),
              IconButton(
                tooltip: 'Next day',
                onPressed: _date.isBefore(today.add(const Duration(days: _daysAhead))) ? () => _shiftDay(1) : null,
                icon: const Icon(Icons.chevron_right),
              ),
              const SizedBox(width: 8),
              DropdownButton<String?>(
                value: _channelId,
                hint: const Text('All channels'),
                onChanged: (v) {
                  _channelId = v;
                  _reload();
                },
                items: [
                  const DropdownMenuItem<String?>(value: null, child: Text('All channels')),
                  ..._channels.map((c) => DropdownMenuItem<String?>(value: c.id, child: Text(c.name))),
                ],
              ),
              IconButton(tooltip: 'Refresh', onPressed: _reload, icon: const Icon(Icons.refresh)),
              const SizedBox(width: 8),
              const StatusChip(status: 'AVAILABLE'),
              const StatusChip(status: 'RESERVED'),
              const StatusChip(status: 'APPROVED'),
            ],
          ),
        ),
        const Divider(height: 1),
        Expanded(
          child: FutureBuilder<_SlotData>(
            future: _future,
            builder: (context, snap) {
              if (snap.connectionState != ConnectionState.done) return const LoadingView(label: 'Loading slots...');
              if (snap.hasError) return ErrorView(error: snap.error!, onRetry: _reload);
              final data = snap.data!;
              if (data.slots.isEmpty) {
                return const EmptyView(
                  icon: Icons.event_busy,
                  title: 'No slots for this day',
                  message: 'Slots are created automatically for the next two weeks. Try another date.',
                );
              }
              final groups = <String, List<Slot>>{};
              for (final s in data.slots) {
                groups.putIfAbsent('${fmtTime(s.startsAt)} - ${fmtTime(s.endsAt)}', () => []).add(s);
              }
              return ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (user.isOrganizer)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Text(
                        'Choose an Available slot and press Reserve. Slots need at least ${data.minLeadHours} hour(s) notice; '
                        'every announcement is reviewed by the Office of Student Affairs before it is published.',
                      ),
                    ),
                  for (final entry in groups.entries) ...[
                    Padding(
                      padding: const EdgeInsets.only(top: 8, bottom: 8),
                      child: Text(entry.key, style: Theme.of(context).textTheme.titleSmall),
                    ),
                    LayoutBuilder(builder: (context, c) {
                      final cols = (c.maxWidth / 300).floor().clamp(1, 4).toInt();
                      const gap = 12.0;
                      final w = (c.maxWidth - gap * (cols - 1)) / cols;
                      return Wrap(
                        spacing: gap,
                        runSpacing: gap,
                        children: [
                          for (final s in entry.value)
                            SizedBox(
                              width: w,
                              child: _SlotCard(
                                slot: s,
                                channel: _channelOf(s.channelId),
                                user: user,
                                minLeadHours: data.minLeadHours,
                                onReserve: () => _reserve(s),
                                onOpen: s.announcement == null ? null : () => _open(s.announcement!.id),
                              ),
                            ),
                        ],
                      );
                    }),
                  ],
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}

class _SlotCard extends StatelessWidget {
  const _SlotCard({
    required this.slot,
    required this.channel,
    required this.user,
    required this.minLeadHours,
    required this.onReserve,
    required this.onOpen,
  });

  final Slot slot;
  final Channel channel;
  final AppUser user;
  final int minLeadHours;
  final VoidCallback onReserve;
  final VoidCallback? onOpen;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final a = slot.announcement;
    String? detail;
    if (a != null) {
      detail = slot.mine ? 'Your announcement: ${a.title}' : '${a.title}\nby ${a.organizerName}';
    } else if (slot.status == 'AVAILABLE' && !slot.bookable) {
      detail = 'Too soon or already past (needs $minLeadHours h notice).';
    } else if (slot.status != 'AVAILABLE') {
      detail = 'Held by another organizer.';
    }

    Widget? action;
    if (user.isOrganizer && slot.bookable) {
      action = FilledButton.icon(onPressed: onReserve, icon: const Icon(Icons.add), label: const Text('Reserve'));
    } else if (onOpen != null) {
      action = TextButton(onPressed: onOpen, child: const Text('View details'));
    }

    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: Text(channel.name, style: theme.textTheme.titleSmall)),
                StatusChip(status: slot.status),
              ],
            ),
            const SizedBox(height: 4),
            Text('${fmtTime(slot.startsAt)} - ${fmtTime(slot.endsAt)}  |  max ${channel.maxChars} chars',
                style: theme.textTheme.bodySmall),
            if (detail != null) ...[
              const SizedBox(height: 8),
              Text(detail, maxLines: 3, overflow: TextOverflow.ellipsis),
            ],
            if (action != null) ...[
              const SizedBox(height: 10),
              Align(alignment: Alignment.centerRight, child: action),
            ],
          ],
        ),
      ),
    );
  }
}
