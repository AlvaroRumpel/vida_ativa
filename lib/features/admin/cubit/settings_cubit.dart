import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:sentry_flutter/sentry_flutter.dart';

import 'package:vida_ativa/features/admin/cubit/settings_state.dart';

class SettingsCubit extends Cubit<SettingsState> {
  final FirebaseFirestore _firestore;

  SettingsCubit({required FirebaseFirestore firestore})
      : _firestore = firestore,
        super(const SettingsInitial()) {
    _loadSettings();
  }

  Future<void> _loadSettings() async {
    try {
      final snap = await _firestore.collection('config').doc('booking').get();
      final bookingData = snap.data();

      emit(SettingsLoaded(
        isAccessTokenConfigured:
            bookingData?['mpAccessTokenConfigured'] ?? false,
        isWebhookSecretConfigured:
            bookingData?['mpWebhookSecretConfigured'] ?? false,
        pixEnabled: bookingData?['pixEnabled'] ?? true,
      ));
    } catch (e, s) {
      Sentry.captureException(e, stackTrace: s);
      emit(const SettingsError('Erro ao carregar configurações.'));
    }
  }

  /// Salva credenciais em config/mercadopago (que nenhum cliente lê) e, no mesmo
  /// lote, os indicadores mp*Configured em config/booking.
  /// Apenas campos não-vazios são escritos (merge: true).
  /// NUNCA retorna ou armazena o valor do token no estado Flutter.
  Future<void> saveCredentials({
    String? accessToken,
    String? webhookSecret,
  }) async {
    final data = <String, dynamic>{};
    final flags = <String, dynamic>{};
    if (accessToken != null && accessToken.trim().isNotEmpty) {
      data['accessToken'] = accessToken.trim();
      flags['mpAccessTokenConfigured'] = true;
    }
    if (webhookSecret != null && webhookSecret.trim().isNotEmpty) {
      data['webhookSecret'] = webhookSecret.trim();
      flags['mpWebhookSecretConfigured'] = true;
    }
    if (data.isEmpty) return;

    data['updatedAt'] = FieldValue.serverTimestamp();

    try {
      final config = _firestore.collection('config');
      final batch = _firestore.batch()
        ..set(config.doc('mercadopago'), data, SetOptions(merge: true))
        ..set(config.doc('booking'), flags, SetOptions(merge: true));
      await batch.commit();
      await _loadSettings();
    } catch (e, s) {
      Sentry.captureException(e, stackTrace: s);
      rethrow;
    }
  }

  /// Atualiza pixEnabled em config/booking (mesmo path que AdminBookingCubit).
  Future<void> setPixEnabled(bool enabled) async {
    try {
      await _firestore
          .collection('config')
          .doc('booking')
          .set({'pixEnabled': enabled}, SetOptions(merge: true));
      await _loadSettings();
    } catch (e, s) {
      Sentry.captureException(e, stackTrace: s);
      rethrow;
    }
  }

  Future<void> reload() => _loadSettings();
}
