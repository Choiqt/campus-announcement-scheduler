// Data models mirroring the API (see docs/openapi.yaml).

String _s(dynamic v) => v == null ? '' : v.toString();
String? _ns(dynamic v) => v?.toString();
int _i(dynamic v) => v is int ? v : int.tryParse(_s(v)) ?? 0;
bool _b(dynamic v) => v == true;
DateTime _d(dynamic v) => DateTime.tryParse(_s(v))?.toLocal() ?? DateTime.fromMillisecondsSinceEpoch(0);
DateTime? _nd(dynamic v) => v == null ? null : DateTime.tryParse(_s(v))?.toLocal();
Map<String, dynamic> _m(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};

class Roles {
  static const organizer = 'ORGANIZER';
  static const approver = 'APPROVER';
  static const admin = 'ADMIN';
}

class AppUser {
  AppUser({required this.id, required this.username, required this.displayName, required this.role, this.organization});
  final String id;
  final String username;
  final String displayName;
  final String role;
  final String? organization;

  bool get isOrganizer => role == Roles.organizer;
  bool get isApprover => role == Roles.approver;
  bool get isAdmin => role == Roles.admin;

  factory AppUser.fromJson(Map<String, dynamic> j) => AppUser(
        id: _s(j['id']),
        username: _s(j['username']),
        displayName: _s(j['displayName']),
        role: _s(j['role']),
        organization: _ns(j['organization']),
      );
}

class Channel {
  Channel({required this.id, required this.name, required this.description, required this.maxChars});
  final String id;
  final String name;
  final String description;
  final int maxChars;

  factory Channel.fromJson(Map<String, dynamic> j) => Channel(
        id: _s(j['id']),
        name: _s(j['name']),
        description: _s(j['description']),
        maxChars: _i(j['maxChars']),
      );
}

class SlotAnnouncement {
  SlotAnnouncement({required this.id, required this.title, required this.status, required this.organizerName});
  final String id;
  final String title;
  final String status;
  final String organizerName;
}

class Slot {
  Slot({
    required this.id,
    required this.channelId,
    required this.campusDate,
    required this.startsAt,
    required this.endsAt,
    required this.status,
    required this.bookable,
    required this.mine,
    this.announcement,
  });

  final String id;
  final String channelId;
  final String campusDate;
  final DateTime startsAt;
  final DateTime endsAt;
  final String status; // AVAILABLE | RESERVED | APPROVED
  final bool bookable;
  final bool mine;
  final SlotAnnouncement? announcement;

  factory Slot.fromJson(Map<String, dynamic> j) {
    final a = j['announcement'];
    return Slot(
      id: _s(j['id']),
      channelId: _s(j['channelId']),
      campusDate: _s(j['campusDate']),
      startsAt: _d(j['startsAt']),
      endsAt: _d(j['endsAt']),
      status: _s(j['status']),
      bookable: _b(j['bookable']),
      mine: _b(j['mine']),
      announcement: a is Map
          ? SlotAnnouncement(
              id: _s(a['id']),
              title: _s(a['title']),
              status: _s(a['status']),
              organizerName: _s(a['organizerName']),
            )
          : null,
    );
  }
}

class ReviewInfo {
  ReviewInfo({required this.decision, required this.byName, required this.at, this.note});
  final String decision;
  final String byName;
  final DateTime at;
  final String? note;
}

class PublishInfo {
  PublishInfo({required this.attempts, required this.runs, this.lastError, this.publishedAt, this.gatewayRef});
  final int attempts;
  final int runs;
  final String? lastError;
  final DateTime? publishedAt;
  final String? gatewayRef;
}

class Announcement {
  Announcement({
    required this.id,
    required this.title,
    required this.body,
    required this.audience,
    required this.category,
    required this.status,
    required this.sensitive,
    required this.channelId,
    required this.channelName,
    required this.slotId,
    required this.startsAt,
    required this.organizerId,
    required this.organizerName,
    required this.organization,
    required this.createdAt,
    required this.updatedAt,
    required this.publish,
    this.review,
  });

  final String id;
  final String title;
  final String body;
  final String audience;
  final String category;
  final String status;
  final bool sensitive;
  final String channelId;
  final String channelName;
  final String slotId;
  final DateTime startsAt;
  final String organizerId;
  final String organizerName;
  final String? organization;
  final DateTime createdAt;
  final DateTime updatedAt;
  final PublishInfo publish;
  final ReviewInfo? review;

  factory Announcement.fromJson(Map<String, dynamic> j) {
    final r = j['review'];
    final p = _m(j['publish']);
    return Announcement(
      id: _s(j['id']),
      title: _s(j['title']),
      body: _s(j['body']),
      audience: _s(j['audience']),
      category: _s(j['category']),
      status: _s(j['status']),
      sensitive: _b(j['sensitive']),
      channelId: _s(j['channelId']),
      channelName: _s(j['channelName']),
      slotId: _s(j['slotId']),
      startsAt: _d(j['startsAt']),
      organizerId: _s(j['organizerId']),
      organizerName: _s(j['organizerName']),
      organization: _ns(j['organization']),
      createdAt: _d(j['createdAt']),
      updatedAt: _d(j['updatedAt']),
      publish: PublishInfo(
        attempts: _i(p['attempts']),
        runs: _i(p['runs']),
        lastError: _ns(p['lastError']),
        publishedAt: _nd(p['publishedAt']),
        gatewayRef: _ns(p['gatewayRef']),
      ),
      review: r is Map
          ? ReviewInfo(decision: _s(r['decision']), byName: _s(r['byName']), at: _d(r['at']), note: _ns(r['note']))
          : null,
    );
  }
}

class AuditEntry {
  AuditEntry({required this.at, required this.actor, required this.action, required this.details});
  final DateTime at;
  final String actor;
  final String action;
  final Map<String, dynamic> details;

  factory AuditEntry.fromJson(Map<String, dynamic> j) =>
      AuditEntry(at: _d(j['at']), actor: _s(j['actor']), action: _s(j['action']), details: _m(j['details']));
}

class AppNotification {
  AppNotification({required this.id, required this.at, required this.type, required this.message, required this.read, this.announcementId});
  final String id;
  final DateTime at;
  final String type;
  final String message;
  final bool read;
  final String? announcementId;

  factory AppNotification.fromJson(Map<String, dynamic> j) => AppNotification(
        id: _s(j['id']),
        at: _d(j['at']),
        type: _s(j['type']),
        message: _s(j['message']),
        read: _b(j['read']),
        announcementId: _ns(j['announcementId']),
      );
}

class BoardItem {
  BoardItem({required this.id, required this.title, required this.body, required this.audience, required this.startsAt, required this.channelName});
  final String id;
  final String title;
  final String body;
  final String audience;
  final DateTime startsAt;
  final String channelName;

  factory BoardItem.fromJson(Map<String, dynamic> j) => BoardItem(
        id: _s(j['id']),
        title: _s(j['title']),
        body: _s(j['body']),
        audience: _s(j['audience']),
        startsAt: _d(j['startsAt']),
        channelName: _s(j['channelName']),
      );
}

/// Parses `{ items: [...] }` responses.
List<T> parseItems<T>(dynamic json, T Function(Map<String, dynamic>) f) {
  final items = json is Map ? json['items'] : null;
  if (items is! List) return <T>[];
  return items.whereType<Map>().map((e) => f(Map<String, dynamic>.from(e))).toList();
}
