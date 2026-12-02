// Small formatting helpers (no extra packages needed).

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

String two(int n) => n.toString().padLeft(2, '0');

/// YYYY-MM-DD in local time.
String isoDate(DateTime d) => '${d.year}-${two(d.month)}-${two(d.day)}';

String fmtDate(DateTime d) => '${_days[d.weekday - 1]}, ${_months[d.month - 1]} ${d.day}, ${d.year}';

String fmtShortDate(DateTime d) => '${_days[d.weekday - 1]} ${_months[d.month - 1]} ${d.day}';

String fmtTime(DateTime d) {
  final h = d.hour % 12 == 0 ? 12 : d.hour % 12;
  return '$h:${two(d.minute)} ${d.hour < 12 ? 'AM' : 'PM'}';
}

String fmtDateTime(DateTime d) => '${fmtShortDate(d)}, ${fmtTime(d)}';

/// PENDING_REVIEW -> Pending review
String humanize(String code) {
  if (code.isEmpty) return code;
  final s = code.replaceAll('_', ' ').toLowerCase();
  return s[0].toUpperCase() + s.substring(1);
}

DateTime dateOnly(DateTime d) => DateTime(d.year, d.month, d.day);
