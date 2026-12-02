import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;

import '../config.dart';
import 'api_exception.dart';

/// Thin HTTP client for the approved backend API.
/// - attaches the session token (kept in memory only, never persisted)
/// - sends a correlation ID with every request so UI actions can be traced in server logs
/// - converts every failure into an [ApiException] the UI can present safely
class ApiClient {
  ApiClient({required this.baseUrl, http.Client? client}) : _http = client ?? http.Client();

  final String baseUrl;
  final http.Client _http;
  final Random _rng = Random.secure();

  String? token;

  /// Called when an authenticated request is rejected with 401 (expired/revoked session).
  void Function()? onUnauthenticated;

  Future<dynamic> get(String path, {Map<String, String>? query}) =>
      _send('GET', path, query: query);

  Future<dynamic> post(String path, {Object? body, Map<String, String>? headers}) =>
      _send('POST', path, body: body ?? const <String, dynamic>{}, headers: headers);

  Future<dynamic> put(String path, {required Object body}) => _send('PUT', path, body: body);

  String newKey([String prefix = 'web']) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    final s = List.generate(20, (_) => chars[_rng.nextInt(chars.length)]).join();
    return '${prefix}_$s';
  }

  Future<dynamic> _send(
    String method,
    String path, {
    Map<String, String>? query,
    Object? body,
    Map<String, String>? headers,
  }) async {
    var uri = Uri.parse('$baseUrl$path');
    if (query != null && query.isNotEmpty) uri = uri.replace(queryParameters: query);

    final req = http.Request(method, uri);
    req.headers['Accept'] = 'application/json';
    req.headers['X-Correlation-Id'] = newKey('web');
    if (token != null) req.headers['Authorization'] = 'Bearer $token';
    if (headers != null) req.headers.addAll(headers);
    if (body != null) {
      req.headers['Content-Type'] = 'application/json';
      req.body = jsonEncode(body);
    }

    http.Response res;
    try {
      final streamed = await _http.send(req).timeout(AppConfig.requestTimeout);
      res = await http.Response.fromStream(streamed).timeout(AppConfig.requestTimeout);
    } on TimeoutException {
      throw ApiException.timeout();
    } catch (_) {
      throw ApiException.network();
    }

    dynamic json;
    if (res.body.isNotEmpty) {
      try {
        json = jsonDecode(res.body);
      } catch (_) {
        json = null;
      }
    }
    if (res.statusCode >= 200 && res.statusCode < 300) return json;

    final ex = ApiException.fromResponse(res.statusCode, json, res.headers['x-correlation-id']);
    if (ex.kind == ApiErrorKind.unauthenticated && token != null && path != '/api/auth/login') {
      onUnauthenticated?.call();
    }
    throw ex;
  }
}
