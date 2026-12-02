/// Categories of failure the UI must present differently.
enum ApiErrorKind {
  network,
  timeout,
  badRequest,
  validation,
  unauthenticated,
  forbidden,
  notFound,
  conflict,
  rateLimited,
  server,
}

/// A safe, user-presentable API error. The server never sends stack traces;
/// diagnostic detail stays in the protected server log, linked by [correlationId].
class ApiException implements Exception {
  ApiException({
    required this.kind,
    required this.code,
    required this.message,
    this.status,
    this.fields = const {},
    this.correlationId,
  });

  final ApiErrorKind kind;
  final int? status;
  final String code;
  final String message;
  final Map<String, String> fields;
  final String? correlationId;

  factory ApiException.network() => ApiException(
        kind: ApiErrorKind.network,
        code: 'NETWORK',
        message: 'Cannot reach the server. Check your connection and that the API is running.',
      );

  factory ApiException.timeout() => ApiException(
        kind: ApiErrorKind.timeout,
        code: 'TIMEOUT',
        message: 'The server took too long to respond. Please try again.',
      );

  factory ApiException.fromResponse(int status, dynamic json, String? correlationId) {
    final err = (json is Map && json['error'] is Map) ? json['error'] as Map : const {};
    final code = (err['code'] ?? 'HTTP_$status').toString();
    final fields = <String, String>{};
    if (err['fields'] is Map) {
      (err['fields'] as Map).forEach((k, v) => fields[k.toString()] = v.toString());
    }
    final kind = switch (status) {
      400 || 413 || 415 => ApiErrorKind.badRequest,
      401 => ApiErrorKind.unauthenticated,
      403 => ApiErrorKind.forbidden,
      404 => ApiErrorKind.notFound,
      409 => ApiErrorKind.conflict,
      422 => ApiErrorKind.validation,
      429 => ApiErrorKind.rateLimited,
      _ => ApiErrorKind.server,
    };
    return ApiException(
      kind: kind,
      status: status,
      code: code,
      message: (err['message'] ?? _defaultMessage(kind)).toString(),
      fields: fields,
      correlationId: (err['correlationId'] ?? correlationId)?.toString(),
    );
  }

  static String _defaultMessage(ApiErrorKind kind) => switch (kind) {
        ApiErrorKind.unauthenticated => 'Please sign in to continue.',
        ApiErrorKind.forbidden => 'You do not have permission to do this.',
        ApiErrorKind.notFound => 'The requested item was not found.',
        ApiErrorKind.rateLimited => 'Too many requests. Please wait a moment.',
        _ => 'Something went wrong. Please try again.',
      };

  @override
  String toString() => 'ApiException($status $code): $message';
}
