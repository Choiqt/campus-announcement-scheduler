import 'package:flutter/material.dart';

import '../format.dart';

/// Status badge that never relies on colour alone: it always shows an icon and text,
/// and exposes a screen-reader label. Colour pairs meet WCAG AA contrast.
class StatusChip extends StatelessWidget {
  const StatusChip({super.key, required this.status, this.label});

  final String status;
  final String? label;

  static const _styles = <String, (Color, Color, IconData)>{
    'AVAILABLE': (Color(0xFFE3F4E8), Color(0xFF1B5E20), Icons.event_available),
    'RESERVED': (Color(0xFFFFF1CC), Color(0xFF6B4100), Icons.schedule),
    'APPROVED': (Color(0xFFDCE9FF), Color(0xFF0B3A75), Icons.verified),
    'PENDING_REVIEW': (Color(0xFFFFF1CC), Color(0xFF6B4100), Icons.hourglass_top),
    'PUBLISHING': (Color(0xFFE6E3FF), Color(0xFF2E2585), Icons.sync),
    'PUBLISHED': (Color(0xFFD9F2E1), Color(0xFF0E4D21), Icons.campaign),
    'REJECTED': (Color(0xFFFDE2E2), Color(0xFF8B1A1A), Icons.block),
    'CANCELLED': (Color(0xFFECECEC), Color(0xFF3D3D3D), Icons.cancel),
    'EXPIRED': (Color(0xFFECECEC), Color(0xFF3D3D3D), Icons.timer_off),
    'NEEDS_ACTION': (Color(0xFFFFE3D3), Color(0xFF842B00), Icons.report_problem),
  };

  @override
  Widget build(BuildContext context) {
    final style = _styles[status] ?? (const Color(0xFFECECEC), const Color(0xFF3D3D3D), Icons.info_outline);
    final text = label ?? humanize(status);
    return Semantics(
      label: 'Status: $text',
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: style.$1, borderRadius: BorderRadius.circular(999)),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(style.$3, size: 14, color: style.$2),
            const SizedBox(width: 4),
            Text(text, style: TextStyle(color: style.$2, fontSize: 12, fontWeight: FontWeight.w600)),
          ],
        ),
      ),
    );
  }
}

class SensitiveBadge extends StatelessWidget {
  const SensitiveBadge({super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Sensitive announcement: needs human review',
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          border: Border.all(color: const Color(0xFF8B1A1A)),
          borderRadius: BorderRadius.circular(999),
        ),
        child: const Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.priority_high, size: 14, color: Color(0xFF8B1A1A)),
            SizedBox(width: 2),
            Text('Sensitive', style: TextStyle(color: Color(0xFF8B1A1A), fontSize: 12, fontWeight: FontWeight.w600)),
          ],
        ),
      ),
    );
  }
}
