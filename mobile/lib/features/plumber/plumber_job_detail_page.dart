import "dart:async";
import "dart:math" as math;
import "package:flutter/material.dart";
import "package:geolocator/geolocator.dart";
import "package:latlong2/latlong.dart";
import "package:image_picker/image_picker.dart";
import "package:intl/intl.dart";
import "package:sensors_plus/sensors_plus.dart";
import "package:url_launcher/url_launcher.dart";
import "package:flowguard_plumbing/core/api_client.dart";
import "package:flowguard_plumbing/core/supabase_config.dart";
import "package:flowguard_plumbing/features/plumber/navigation_page.dart";
import "package:flowguard_plumbing/features/shared/flowguard_google_map.dart";
import "package:flowguard_plumbing/features/shared/voice_note_widgets.dart";
import "package:flowguard_plumbing/models/flowguard_models.dart";
import "package:flowguard_plumbing/theme/app_theme.dart";

class PlumberJobDetailPage extends StatefulWidget {
  final ServiceRequestItem job;
  final String plumberId;
  final String plumberName;
  final VoidCallback onUpdated;
  final VoidCallback onOpenChat;

  const PlumberJobDetailPage({
    super.key,
    required this.job,
    required this.plumberId,
    required this.plumberName,
    required this.onUpdated,
    required this.onOpenChat,
  });

  @override
  State<PlumberJobDetailPage> createState() => _PlumberJobDetailPageState();
}

class _PlumberJobDetailPageState extends State<PlumberJobDetailPage> {
  late ServiceRequestItem _job;
  QuotationData? _quote;
  bool _loading = true;
  bool _busy = false;
  String _tripState = "idle"; // idle | on_the_way | arrived
  double? _plumberLat;
  double? _plumberLng;
  List<LatLng> _routePoints = [];
  String _gpsMessage = "GPS standby";
  bool _gpsError = false;
  StreamSubscription<Position>? _gpsSub;
  StreamSubscription<GyroscopeEvent>? _gyroSub;
  final StreamController<Position> _navPositionController =
      StreamController<Position>.broadcast();
  Position? _lastPosition;
  DateTime? _lastServerPushAt;
  double? _fusedHeading;
  DateTime? _lastGyroAt;
  bool _disposed = false;
  List<dynamic> _history = [];
  final List<String> _uploadedPhotoNames = [];
  String? _loadError;

  final _labourCtrl = TextEditingController();
  final _transportCtrl = TextEditingController();
  final _otherCtrl = TextEditingController(text: "0");
  final _notesCtrl = TextEditingController();
  final List<_QuoteLineItemControllers> _quoteItems = [
    _QuoteLineItemControllers(),
  ];

  @override
  void initState() {
    super.initState();
    _job = widget.job;
    _loadJobDetails();
  }

  @override
  void dispose() {
    _disposed = true;
    if (_gpsSub != null) {
      // Leaving the page ends sharing so the customer never sees a stale pin.
      FlowGuardApiClient.stopLiveLocation().catchError((_) {});
    }
    _gpsSub?.cancel();
    _gyroSub?.cancel();
    _navPositionController.close();
    _labourCtrl.dispose();
    _transportCtrl.dispose();
    _otherCtrl.dispose();
    _notesCtrl.dispose();
    for (final item in _quoteItems) {
      item.dispose();
    }
    super.dispose();
  }

  Future<void> _loadJobDetails() async {
    if (!mounted) return;
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final client = SupabaseConfig.client;
      final reqRow = await client
          .from("service_requests")
          .select()
          .eq("id", _job.id)
          .maybeSingle();

      if (reqRow != null) {
        _job = ServiceRequestItem.fromJson(reqRow);
      }

      final histRows = await client
          .from("request_history")
          .select("action, created_at")
          .eq("request_id", _job.id)
          .order("created_at", ascending: true);
      _history = List<dynamic>.from(histRows);
      _tripState = _deriveTripState(_history);

      final quoteRows = await client
          .from("quotations")
          .select()
          .eq("ticket_number", _job.ticketNumber)
          .order("created_at", ascending: false)
          .limit(1);

      QuotationData? loadedQuote;
      if (quoteRows.isNotEmpty) {
        loadedQuote = QuotationData.fromJson(quoteRows.first);
      }

      final snap = await FlowGuardApiClient.fetchTrackingSnapshot(
        viewerRole: "plumber",
        ticket: _job.ticketNumber,
      );
      final plumbersList = snap?["plumbers"] as List?;
      final plumberMap = (plumbersList != null && plumbersList.isNotEmpty)
          ? plumbersList.first as Map<String, dynamic>
          : snap?["plumber"] as Map<String, dynamic>?;

      List<LatLng> routePts = _routePoints;
      if (_tripState == "on_the_way") {
        final routeData = await FlowGuardApiClient.fetchRoutePoints(
          ticket: _job.ticketNumber,
          viewerRole: "plumber",
          fromLat: _plumberLat,
          fromLng: _plumberLng,
        );
        if (routeData != null && routeData.points.isNotEmpty) {
          routePts = routeData.points
              .map((p) => LatLng(p["lat"]!, p["lng"]!))
              .toList();
        }
      }

      if (mounted) {
        setState(() {
          _quote = loadedQuote;
          _plumberLat = (plumberMap?["lat"] as num?)?.toDouble() ?? _plumberLat;
          _plumberLng = (plumberMap?["lng"] as num?)?.toDouble() ?? _plumberLng;
          _routePoints = routePts;
          _loading = false;
        });
      }

      if (_disposed || !mounted) return;
      if (_tripState == "on_the_way" && _job.isActive) {
        await _startGpsStream();
      } else {
        await _stopGpsStream(disableSharing: !_job.isActive);
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadError = "Unable to load job details. Check your connection.";
        });
      }
    }
  }

  String _deriveTripState(List<dynamic> history) {
    for (int i = history.length - 1; i >= 0; i--) {
      final item = history[i];
      if (item is Map) {
        final action = (item["action"] ?? item["event"] ?? "").toString();
        if (action == "arrived") return "arrived";
        if (action == "trip_started") return "on_the_way";
        if (action == "trip_cancelled") return "idle";
      }
    }
    return "idle";
  }

  Future<bool> _ensureLocationPermission() async {
    final enabled = await Geolocator.isLocationServiceEnabled();
    if (!enabled) {
      if (mounted) {
        setState(() {
          _gpsError = true;
          _gpsMessage = "Device GPS is turned off. Enable Location to track.";
        });
      }
      return false;
    }

    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      if (mounted) {
        setState(() {
          _gpsError = true;
          _gpsMessage = "Location permission denied. Grant access in Settings.";
        });
      }
      return false;
    }
    return true;
  }

  bool _gpsStarting = false;

  /// Overlapping calls (refresh, pull-to-refresh, an action) must not each open a stream.
  Future<void> _startGpsStream() async {
    if (_gpsStarting) return;
    _gpsStarting = true;
    try {
      await _startGpsStreamOnce();
    } finally {
      _gpsStarting = false;
    }
  }

  Future<void> _startGpsStreamOnce() async {
    final ok = await _ensureLocationPermission();
    if (!ok || _disposed || !mounted) return;

    await _gpsSub?.cancel();
    await _gyroSub?.cancel();
    _lastGyroAt = DateTime.now();
    _gyroSub = gyroscopeEventStream().listen(
      (event) {
        final now = DateTime.now();
        final dt = _lastGyroAt == null
            ? 0.0
            : now.difference(_lastGyroAt!).inMilliseconds / 1000.0;
        _lastGyroAt = now;
        if (_fusedHeading != null && dt > 0 && dt < 0.5) {
          final deltaDeg = -(event.z * (180.0 / math.pi)) * dt;
          _fusedHeading = (_fusedHeading! + deltaDeg + 360.0) % 360.0;
        }
      },
      onError: (_) {},
    );
    if (mounted) {
      setState(() {
        _gpsError = false;
        _gpsMessage = "Live GPS streaming to customer & dispatch";
      });
    }

    try {
      final initial = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
        ),
      );
      await _pushLocation(initial);
    } catch (_) {}

    if (_disposed || !mounted) return;
    _gpsSub = Geolocator.getPositionStream(
      locationSettings: AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 5,
        // Foreground service keeps tracking alive when the screen locks.
        foregroundNotificationConfig: const ForegroundNotificationConfig(
          notificationTitle: "FlowGuard trip in progress",
          notificationText: "Sharing your live location with the customer",
          enableWakeLock: true,
        ),
      ),
    ).listen(
      (pos) => _pushLocation(pos),
      onError: (_) {
        if (mounted) {
          setState(() {
            _gpsError = true;
            _gpsMessage = "GPS signal lost — retrying automatically";
          });
        }
      },
    );
  }

  Future<void> _stopGpsStream({bool disableSharing = true}) async {
    await _gpsSub?.cancel();
    _gpsSub = null;
    await _gyroSub?.cancel();
    _gyroSub = null;
    if (disableSharing) {
      await FlowGuardApiClient.stopLiveLocation().catchError((_) {});
    }
    if (mounted) {
      setState(() {
        _gpsError = false;
        _gpsMessage = _tripState == "arrived"
            ? "Arrived — live trip tracking stopped"
            : "GPS standby";
      });
    }
  }

  Future<void> _pushLocation(Position pos) async {
    _lastPosition = pos;
    if (!_navPositionController.isClosed) {
      _navPositionController.add(pos);
    }
    if (pos.heading >= 0 && pos.speed > 0.8) {
      _fusedHeading = pos.heading;
    } else {
      _fusedHeading ??= (pos.heading >= 0 ? pos.heading : 0.0);
    }
    if (mounted) {
      setState(() {
        _plumberLat = pos.latitude;
        _plumberLng = pos.longitude;
        _gpsError = false;
        _gpsMessage = "Live GPS active (${pos.accuracy.round()}m accuracy)";
      });
    }
    final now = DateTime.now();
    if (_lastServerPushAt != null &&
        now.difference(_lastServerPushAt!) <
            const Duration(milliseconds: 2500)) {
      return;
    }
    _lastServerPushAt = now;
    try {
      await FlowGuardApiClient.pushLiveLocation(
        lat: pos.latitude,
        lng: pos.longitude,
        accuracy: pos.accuracy,
        heading: _fusedHeading,
        speed: pos.speed,
      );
    } catch (_) {
      if (mounted) {
        setState(() {
          _gpsError = true;
          _gpsMessage = "Offline — will resend on the next GPS update";
        });
      }
    }
  }

  Future<void> _performAction(String action, {List<String>? photos}) async {
    setState(() => _busy = true);
    try {
      await FlowGuardApiClient.performJobAction(
        ticketOrId: _job.ticketNumber,
        action: action,
        photos: photos,
      );
      await _loadJobDetails();
      widget.onUpdated();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text("Update failed: $e")),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openNavigationPage() async {
    if (_job.customerLat == null || _job.customerLng == null || !mounted) {
      return;
    }
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => NavigationPage(
          ticket: _job.ticketNumber,
          customerName: _job.customerName ?? "Customer",
          destinationLat: _job.customerLat!,
          destinationLng: _job.customerLng!,
          positionStream: _navPositionController.stream,
          initialPosition: _lastPosition,
          onArrived: _handleArrived,
        ),
      ),
    );
  }

  Future<void> _handleStartTrip() async {
    final ok = await _ensureLocationPermission();
    if (!ok) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(_gpsMessage)),
        );
      }
      return;
    }
    await _performAction("start_trip");
    if (mounted && _tripState == "on_the_way") {
      await _openNavigationPage();
    }
  }

  Future<void> _handleArrived() async {
    // Only stop tracking once the server has accepted "arrived".
    setState(() => _busy = true);
    try {
      await FlowGuardApiClient.performJobAction(
        ticketOrId: _job.ticketNumber,
        action: "arrived",
      );
      await _stopGpsStream(disableSharing: true);
      await _loadJobDetails();
      widget.onUpdated();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text("Update failed: $e")),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  double _parseNum(TextEditingController c) =>
      double.tryParse(c.text.trim().replaceAll(",", "")) ?? 0;

  double get _materialsSubtotal {
    double sum = 0;
    for (final item in _quoteItems) {
      final name = item.nameCtrl.text.trim();
      final qty = math.max(1.0, _parseNum(item.qtyCtrl));
      final price = math.max(0.0, _parseNum(item.priceCtrl));
      if (name.isNotEmpty || price > 0) {
        sum += qty * price;
      }
    }
    return sum;
  }

  double get _quoteTotal =>
      _parseNum(_labourCtrl) +
      _materialsSubtotal +
      _parseNum(_transportCtrl) +
      _parseNum(_otherCtrl);

  List<Map<String, dynamic>> get _validQuoteItemsPayload {
    final list = <Map<String, dynamic>>[];
    for (final item in _quoteItems) {
      final name = item.nameCtrl.text.trim();
      if (name.isEmpty) continue;
      list.add({
        "name": name,
        "quantity": math.max(1, _parseNum(item.qtyCtrl).round()),
        "unitPrice": math.max(0, _parseNum(item.priceCtrl)),
      });
    }
    return list;
  }

  Future<void> _submitQuotation() async {
    if (_parseNum(_labourCtrl) <= 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text("Please enter a Labour charge above ₦0.")),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      await FlowGuardApiClient.submitQuotation(
        ticketNumber: _job.ticketNumber,
        labourCharge: _parseNum(_labourCtrl),
        materialsCost: _materialsSubtotal,
        transportCharge: _parseNum(_transportCtrl),
        otherCharges: _parseNum(_otherCtrl),
        items: _validQuoteItemsPayload,
        notes: _notesCtrl.text.trim(),
      );
      await _loadJobDetails();
      widget.onUpdated();

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text("Quotation submitted for customer & admin review."),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text("Could not submit quote: $e")),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _uploadJobPhoto(ImageSource source) async {
    try {
      final picked = await ImagePicker().pickImage(
        source: source,
        imageQuality: 78,
        maxWidth: 1400,
      );
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      final url = await FlowGuardApiClient.uploadRequestPhoto(
        bytes: bytes,
        filename: picked.name,
      );
      if (mounted) {
        setState(() => _uploadedPhotoNames.add(url));
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text("Uploaded ${picked.name}")),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text("Photo upload failed: $e")),
        );
      }
    }
  }

  int _stepIndex(String status) {
    if (status == "completed" ||
        status == "work_completed" ||
        status == "awaiting_final_payment") {
      return 3;
    }
    if (status == "in_progress" || status == "approved") return 2;
    if (status == "inspection_required" ||
        status == "quotation_submitted" ||
        status == "quoted" ||
        status == "awaiting_approval") {
      return 1;
    }
    return 0;
  }

  String _initials(String? name) {
    final parts = (name ?? "FG")
        .trim()
        .split(RegExp(r"\s+"))
        .where((p) => p.isNotEmpty)
        .toList();
    if (parts.isEmpty) return "FG";
    if (parts.length == 1) {
      return parts.first
          .substring(0, parts.first.length >= 2 ? 2 : 1)
          .toUpperCase();
    }
    return "${parts.first[0]}${parts[1][0]}".toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final badge = StatusBadgeMeta.fromStatus(_job.status);
    final naira = NumberFormat("#,##0");
    final showMap = _job.status != "completed" && _job.status != "cancelled";
    final stepIdx = _stepIndex(_job.status);

    return Scaffold(
      backgroundColor: FlowGuardTheme.surface,
      appBar: showMap
          ? null
          : AppBar(
              backgroundColor: FlowGuardTheme.surface,
              foregroundColor: FlowGuardTheme.navy,
              elevation: 0,
              title: Text(
                _job.ticketNumber,
                style: const TextStyle(
                  fontFamily: FlowGuardTheme.displayFont,
                  fontWeight: FontWeight.w700,
                ),
              ),
              actions: [
                IconButton(
                  tooltip: "Refresh job",
                  onPressed: _loadJobDetails,
                  icon: const Icon(Icons.refresh_rounded),
                ),
              ],
            ),
      body: _loading
          ? const _PlumberJobSkeleton()
          : RefreshIndicator(
              onRefresh: _loadJobDetails,
              child: ListView(
                padding: const EdgeInsets.only(bottom: 40),
                children: [
                  if (showMap)
                    Stack(
                      children: [
                        FlowGuardGoogleMap(
                          customerLat: _job.customerLat,
                          customerLng: _job.customerLng,
                          plumberLat: _plumberLat,
                          plumberLng: _plumberLng,
                          plumberLabel: widget.plumberName,
                          routePoints: _routePoints,
                          height: _tripState == "on_the_way" ? 300 : 250,
                          allowFullscreen: true,
                          followMe: _tripState == "on_the_way",
                          enable3D: _tripState == "on_the_way",
                        ),
                        SafeArea(
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                InkWell(
                                  onTap: () => Navigator.of(context).pop(),
                                  borderRadius: BorderRadius.circular(999),
                                  child: Container(
                                    width: 44,
                                    height: 44,
                                    decoration: const BoxDecoration(
                                      color: Colors.white,
                                      shape: BoxShape.circle,
                                      boxShadow: [
                                        BoxShadow(
                                          color: Colors.black26,
                                          blurRadius: 8,
                                          offset: Offset(0, 2),
                                        ),
                                      ],
                                    ),
                                    child: const Icon(
                                      Icons.arrow_back_rounded,
                                      color: FlowGuardTheme.navy,
                                    ),
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 12,
                                    vertical: 8,
                                  ),
                                  decoration: BoxDecoration(
                                    color: FlowGuardTheme.navy,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: Text(
                                    _job.ticketNumber,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),

                  // Flat-row cream bottom sheet body
                  Transform.translate(
                    offset: Offset(0, showMap ? -20 : 0),
                    child: Container(
                      decoration: BoxDecoration(
                        color: FlowGuardTheme.surface,
                        borderRadius: showMap
                            ? const BorderRadius.vertical(
                                top: Radius.circular(28),
                              )
                            : BorderRadius.zero,
                      ),
                      padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (showMap)
                            Center(
                              child: Container(
                                width: 40,
                                height: 4,
                                margin: const EdgeInsets.only(bottom: 16),
                                decoration: BoxDecoration(
                                  color: FlowGuardTheme.border,
                                  borderRadius: BorderRadius.circular(999),
                                ),
                              ),
                            ),

                          if (_loadError != null) ...[
                            Container(
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(
                                color: FlowGuardTheme.navy,
                                borderRadius: BorderRadius.circular(16),
                              ),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      "You're offline, your job is not. $_loadError",
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12.5,
                                      ),
                                    ),
                                  ),
                                  TextButton(
                                    onPressed: _loadJobDetails,
                                    child: const Text(
                                      "Retry",
                                      style: TextStyle(
                                        color: FlowGuardTheme.gold,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(height: 14),
                          ],

                          // Hero title + status
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(
                                child: Text(
                                  _job.problemCategory,
                                  style: const TextStyle(
                                    fontFamily: FlowGuardTheme.displayFont,
                                    fontSize: 24,
                                    height: 1.15,
                                    fontWeight: FontWeight.w700,
                                    letterSpacing: -0.5,
                                    color: FlowGuardTheme.navy,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Text(
                                badge.label,
                                style: const TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w600,
                                  color: FlowGuardTheme.mutedText,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Text(
                            _gpsMessage,
                            style: TextStyle(
                              fontSize: 12.5,
                              color: _gpsError
                                  ? const Color(0xFFB91C1C)
                                  : FlowGuardTheme.mutedText,
                            ),
                          ),
                          const SizedBox(height: 14),

                          // 4-segment progress line
                          Row(
                            children: List.generate(4, (idx) {
                              return Expanded(
                                child: Container(
                                  height: 5,
                                  margin: EdgeInsets.only(
                                    right: idx < 3 ? 6 : 0,
                                  ),
                                  decoration: BoxDecoration(
                                    color: idx <= stepIdx
                                        ? FlowGuardTheme.navy
                                        : FlowGuardTheme.border,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                ),
                              );
                            }),
                          ),

                          if (_tripState == "on_the_way" &&
                              _job.customerLat != null &&
                              _job.customerLng != null) ...[
                            const SizedBox(height: 14),
                            SizedBox(
                              width: double.infinity,
                              height: 46,
                              child: OutlinedButton.icon(
                                onPressed: _openNavigationPage,
                                icon: const Icon(
                                  Icons.navigation_rounded,
                                  size: 18,
                                ),
                                label: const Text("Resume turn-by-turn"),
                              ),
                            ),
                          ],

                          const SizedBox(height: 16),
                          const Divider(
                              color: FlowGuardTheme.border, height: 1),

                          // Customer flat row
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 14),
                            child: Row(
                              children: [
                                Container(
                                  width: 44,
                                  height: 44,
                                  decoration: const BoxDecoration(
                                    color: FlowGuardTheme.navy,
                                    shape: BoxShape.circle,
                                  ),
                                  alignment: Alignment.center,
                                  child: Text(
                                    _initials(_job.customerName),
                                    style: const TextStyle(
                                      fontFamily: FlowGuardTheme.displayFont,
                                      color: FlowGuardTheme.gold,
                                      fontWeight: FontWeight.w700,
                                      fontSize: 14,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        _job.customerName ?? "Customer",
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w600,
                                          fontSize: 15,
                                          color: FlowGuardTheme.ink,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        (_job.status == "completed" ||
                                                _job.status == "cancelled")
                                            ? "Address hidden after completion"
                                            : _job.addressInKano,
                                        maxLines: 2,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 12.5,
                                          color: FlowGuardTheme.mutedText,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                InkWell(
                                  onTap: () {
                                    Navigator.pop(context);
                                    widget.onOpenChat();
                                  },
                                  borderRadius: BorderRadius.circular(999),
                                  child: Container(
                                    width: 44,
                                    height: 44,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      border: Border.all(
                                        color: FlowGuardTheme.border,
                                      ),
                                      color: Colors.white,
                                    ),
                                    child: const Icon(
                                      Icons.chat_bubble_outline_rounded,
                                      size: 19,
                                      color: FlowGuardTheme.navy,
                                    ),
                                  ),
                                ),
                                if (_job.customerPhone != null &&
                                    _job.customerPhone!.isNotEmpty) ...[
                                  const SizedBox(width: 8),
                                  InkWell(
                                    onTap: () => launchUrl(
                                      Uri.parse("tel:${_job.customerPhone}"),
                                    ),
                                    borderRadius: BorderRadius.circular(999),
                                    child: Container(
                                      width: 44,
                                      height: 44,
                                      decoration: const BoxDecoration(
                                        shape: BoxShape.circle,
                                        color: FlowGuardTheme.navy,
                                      ),
                                      child: const Icon(
                                        Icons.phone_outlined,
                                        size: 19,
                                        color: Colors.white,
                                      ),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),

                          const Divider(
                              color: FlowGuardTheme.border, height: 1),

                          // Issue & photos flat row
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 14),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  "ISSUE",
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    letterSpacing: 0.6,
                                    color: FlowGuardTheme.mutedText,
                                  ),
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  _job.description,
                                  style: const TextStyle(
                                    fontSize: 14,
                                    height: 1.45,
                                    color: FlowGuardTheme.ink,
                                  ),
                                ),
                                ..._job.photos
                                    .where(
                                      (p) =>
                                          VoiceNoteBubblePlayer.isAudioUrl(p),
                                    )
                                    .map((v) =>
                                        VoiceNoteBubblePlayer(rawUrl: v)),
                                if (_job.photos.any(
                                  (p) => !VoiceNoteBubblePlayer.isAudioUrl(p),
                                )) ...[
                                  const SizedBox(height: 10),
                                  SizedBox(
                                    height: 82,
                                    child: ListView.separated(
                                      scrollDirection: Axis.horizontal,
                                      itemCount: _job.photos
                                          .where(
                                            (p) => !VoiceNoteBubblePlayer
                                                .isAudioUrl(
                                              p,
                                            ),
                                          )
                                          .length,
                                      separatorBuilder: (_, __) =>
                                          const SizedBox(width: 8),
                                      itemBuilder: (_, idx) {
                                        final imgs = _job.photos
                                            .where(
                                              (p) => !VoiceNoteBubblePlayer
                                                  .isAudioUrl(p),
                                            )
                                            .toList();
                                        return ClipRRect(
                                          borderRadius:
                                              BorderRadius.circular(12),
                                          child: Image.network(
                                            FlowGuardApiClient
                                                .authenticatedFileUrl(
                                              imgs[idx],
                                            ),
                                            headers: FlowGuardApiClient
                                                .fileAuthHeaders(
                                              FlowGuardApiClient
                                                  .authenticatedFileUrl(
                                                imgs[idx],
                                              ),
                                            ),
                                            width: 82,
                                            height: 82,
                                            fit: BoxFit.cover,
                                            errorBuilder: (_, __, ___) =>
                                                Container(
                                              width: 82,
                                              height: 82,
                                              color: FlowGuardTheme.border,
                                              child: const Icon(
                                                Icons.image_outlined,
                                              ),
                                            ),
                                          ),
                                        );
                                      },
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),

                          const Divider(
                              color: FlowGuardTheme.border, height: 1),
                          const SizedBox(height: 16),

                          // Single contextual workflow action / quotation builder
                          _buildDynamicWorkflowCard(naira),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
    );
  }

  Widget _buildDynamicWorkflowCard(NumberFormat naira) {
    if (_job.status == "completed" || _job.status == "cancelled") {
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xFFECFDF5),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: const Color(0xFFA7F3D0)),
        ),
        child: Row(
          children: [
            const Icon(Icons.verified_rounded, color: Color(0xFF059669)),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                _job.status == "completed"
                    ? "Closed. Payout recorded."
                    : "This service request was cancelled.",
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  color: Color(0xFF065F46),
                ),
              ),
            ),
          ],
        ),
      );
    }

    if (_job.status == "new" ||
        _job.status == "pending" ||
        _job.status == "contacted") {
      return _actionCard(
        title: "New Job Assignment",
        subtitle: "Review the job, then accept.",
        buttonLabel: "Accept Assignment",
        onPressed: _busy ? null : () => _performAction("accept"),
      );
    }

    if ((_job.status == "scheduled" || _job.status == "inspection_required") &&
        _tripState == "idle") {
      return _actionCard(
        title: "Ready to Travel",
        subtitle: "Start trip to share your live location.",
        buttonLabel: "Start Trip",
        onPressed: _busy ? null : _handleStartTrip,
      );
    }

    if (_tripState == "on_the_way") {
      return _actionCard(
        title: "En Route to Property",
        subtitle: "The customer can see you. Tap when you arrive.",
        buttonLabel: "Arrived at Property",
        onPressed: _busy ? null : _handleArrived,
      );
    }

    if ((_tripState == "arrived" ||
            _job.status == "scheduled" ||
            _job.status == "inspection_required" ||
            _job.status == "quotation_submitted") &&
        (_quote == null || _quote!.approvalStatus == "rejected")) {
      return _buildQuotationBuilder(naira);
    }

    if ((_job.status == "quoted" ||
            _job.status == "awaiting_approval" ||
            _job.status == "quotation_submitted") &&
        _quote != null) {
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: FlowGuardTheme.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              "Quotation Submitted",
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w800,
                color: FlowGuardTheme.navy,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              "Total: ₦${naira.format(_quote!.totalAmount)} • Status: ${_quote!.approvalStatus == "approved" ? "Approved" : _quote!.approvalStatus == "rejected" ? "Declined" : "Pending"}",
              style: const TextStyle(
                fontWeight: FontWeight.w700,
                color: FlowGuardTheme.navy,
              ),
            ),
            const SizedBox(height: 6),
            const Text(
              "Waiting for customer approval before starting repair work.",
              style: TextStyle(fontSize: 12, color: FlowGuardTheme.mutedText),
            ),
            if (_quote!.approvalStatus == "approved") ...[
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: _busy ? null : () => _performAction("start_work"),
                  child: const Text("Start Work", maxLines: 1),
                ),
              ),
            ],
          ],
        ),
      );
    }

    if (_job.status == "approved") {
      return _actionCard(
        title: "Quotation Approved",
        subtitle: "Quote approved. Start work.",
        buttonLabel: "Start Work",
        onPressed: _busy ? null : () => _performAction("start_work"),
      );
    }

    if (_job.status == "in_progress") {
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: FlowGuardTheme.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              "Work in Progress",
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w800,
                color: FlowGuardTheme.navy,
              ),
            ),
            const SizedBox(height: 6),
            const Text(
              "Add before and after photos, then finish.",
              style: TextStyle(fontSize: 12, color: FlowGuardTheme.mutedText),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _busy
                        ? null
                        : () => _uploadJobPhoto(ImageSource.camera),
                    icon: const Icon(Icons.camera_alt_outlined, size: 18),
                    label: const Text("Camera"),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _busy
                        ? null
                        : () => _uploadJobPhoto(ImageSource.gallery),
                    icon: const Icon(Icons.photo_library_outlined, size: 18),
                    label: const Text("Gallery"),
                  ),
                ),
              ],
            ),
            if (_uploadedPhotoNames.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(
                "${_uploadedPhotoNames.length} photo(s) uploaded",
                style: const TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: Color(0xFF059669),
                ),
              ),
            ],
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: _busy
                    ? null
                    : () {
                        if (_uploadedPhotoNames.isEmpty) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                              content: Text(
                                "Upload at least one work photo before marking complete.",
                              ),
                            ),
                          );
                          return;
                        }
                        _performAction(
                          "complete_work",
                          photos: _uploadedPhotoNames,
                        );
                      },
                child: const Text("Mark Work Complete", maxLines: 1),
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: FlowGuardTheme.border),
      ),
      child: const Text(
        "Done. Waiting for payment check.",
        style: TextStyle(
          fontWeight: FontWeight.w700,
          color: FlowGuardTheme.navy,
        ),
      ),
    );
  }

  Widget _actionCard({
    required String title,
    required String subtitle,
    required String buttonLabel,
    required VoidCallback? onPressed,
  }) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: FlowGuardTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w800,
              color: FlowGuardTheme.navy,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            subtitle,
            style:
                const TextStyle(fontSize: 12, color: FlowGuardTheme.mutedText),
          ),
          const SizedBox(height: 14),
          ElevatedButton(
            onPressed: onPressed,
            child: _busy
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Text(
                    buttonLabel,
                    maxLines: 1,
                    softWrap: false,
                    overflow: TextOverflow.ellipsis,
                  ),
          ),
        ],
      ),
    );
  }

  Widget _buildQuotationBuilder(NumberFormat naira) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: FlowGuardTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(
                Icons.description_outlined,
                size: 18,
                color: FlowGuardTheme.gold,
              ),
              const SizedBox(width: 8),
              const Expanded(
                child: Text(
                  "Create Itemised Quotation",
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: FlowGuardTheme.navy,
                  ),
                ),
              ),
              OutlinedButton.icon(
                onPressed: () {
                  setState(() {
                    _quoteItems.add(_QuoteLineItemControllers());
                  });
                },
                icon:
                    const Icon(Icons.add, size: 16, color: FlowGuardTheme.gold),
                label: const Text(
                  "Add Item",
                  maxLines: 1,
                  softWrap: false,
                  overflow: TextOverflow.ellipsis,
                ),
                style: OutlinedButton.styleFrom(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  minimumSize: const Size(0, 34),
                  textStyle: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                  ),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: FlowGuardTheme.surface,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: FlowGuardTheme.border),
            ),
            child: Column(
              children: [
                const Row(
                  children: [
                    Expanded(
                      flex: 5,
                      child: Text(
                        "ITEM NAME",
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          color: FlowGuardTheme.mutedText,
                        ),
                      ),
                    ),
                    SizedBox(width: 6),
                    Expanded(
                      flex: 2,
                      child: Text(
                        "QTY",
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          color: FlowGuardTheme.mutedText,
                        ),
                      ),
                    ),
                    SizedBox(width: 6),
                    Expanded(
                      flex: 3,
                      child: Text(
                        "PRICE (₦)",
                        textAlign: TextAlign.right,
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          color: FlowGuardTheme.mutedText,
                        ),
                      ),
                    ),
                    SizedBox(width: 32),
                  ],
                ),
                const SizedBox(height: 8),
                ...List.generate(_quoteItems.length, (idx) {
                  final row = _quoteItems[idx];
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(
                      children: [
                        Expanded(
                          flex: 5,
                          child: TextField(
                            controller: row.nameCtrl,
                            onChanged: (_) => setState(() {}),
                            decoration: const InputDecoration(
                              hintText: "e.g. PVC Pipe, Elbow",
                              isDense: true,
                              contentPadding: EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 10,
                              ),
                            ),
                            style: const TextStyle(fontSize: 13),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          flex: 2,
                          child: TextField(
                            controller: row.qtyCtrl,
                            keyboardType: TextInputType.number,
                            textAlign: TextAlign.center,
                            onChanged: (_) => setState(() {}),
                            decoration: const InputDecoration(
                              isDense: true,
                              contentPadding: EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 10,
                              ),
                            ),
                            style: const TextStyle(fontSize: 13),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          flex: 3,
                          child: TextField(
                            controller: row.priceCtrl,
                            keyboardType: TextInputType.number,
                            textAlign: TextAlign.right,
                            onChanged: (_) => setState(() {}),
                            decoration: const InputDecoration(
                              isDense: true,
                              contentPadding: EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 10,
                              ),
                            ),
                            style: const TextStyle(fontSize: 13),
                          ),
                        ),
                        SizedBox(
                          width: 32,
                          child: IconButton(
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(),
                            icon: Icon(
                              Icons.delete_outline_rounded,
                              size: 18,
                              color: _quoteItems.length > 1
                                  ? Colors.red.shade400
                                  : Colors.grey.shade400,
                            ),
                            onPressed: _quoteItems.length > 1
                                ? () {
                                    setState(() {
                                      final removed = _quoteItems.removeAt(idx);
                                      removed.dispose();
                                    });
                                  }
                                : null,
                          ),
                        ),
                      ],
                    ),
                  );
                }),
                const Divider(height: 16),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      "Materials Subtotal",
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: FlowGuardTheme.navy,
                      ),
                    ),
                    Text(
                      "₦${naira.format(_materialsSubtotal)}",
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w800,
                        color: FlowGuardTheme.navy,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(child: _numField("Labour (₦) *", _labourCtrl)),
              const SizedBox(width: 8),
              Expanded(child: _numField("Transport (₦)", _transportCtrl)),
              const SizedBox(width: 8),
              Expanded(child: _numField("Other (₦)", _otherCtrl)),
            ],
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _notesCtrl,
            maxLines: 2,
            decoration: const InputDecoration(
              hintText: "Work scope or additional notes...",
            ),
          ),
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: FlowGuardTheme.surface,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  "Quotation Total",
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color: FlowGuardTheme.navy,
                  ),
                ),
                Text(
                  "₦${naira.format(_quoteTotal)}",
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w900,
                    color: FlowGuardTheme.navy,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              OutlinedButton.icon(
                onPressed:
                    _quoteTotal <= 0 ? null : () => _showQuotePreview(naira),
                icon: const Icon(Icons.visibility_outlined, size: 17),
                label: const Text(
                  "Preview",
                  maxLines: 1,
                  softWrap: false,
                  overflow: TextOverflow.ellipsis,
                ),
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 13,
                  ),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: ElevatedButton(
                  onPressed: _busy ? null : _submitQuotation,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: FlowGuardTheme.gold,
                    foregroundColor: FlowGuardTheme.navyDark,
                    padding: const EdgeInsets.symmetric(vertical: 13),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  child: _busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text(
                          "Submit Quotation",
                          maxLines: 1,
                          softWrap: false,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontWeight: FontWeight.w800),
                        ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  void _showQuotePreview(NumberFormat naira) {
    final items = _validQuoteItemsPayload;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  "FlowGuard Plumbing",
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: FlowGuardTheme.navy,
                  ),
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    const Text(
                      "QUOTATION",
                      style: TextStyle(
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                        color: FlowGuardTheme.mutedText,
                      ),
                    ),
                    Text(
                      "#${_job.ticketNumber}",
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w800,
                        color: FlowGuardTheme.navy,
                      ),
                    ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 12),
            if (items.isNotEmpty) ...[
              const Text(
                "Materials",
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                  color: FlowGuardTheme.mutedText,
                ),
              ),
              const SizedBox(height: 4),
              ...items.map(
                (it) => Padding(
                  padding: const EdgeInsets.symmetric(vertical: 2),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Expanded(
                        child: Text("${it["name"]} (×${it["quantity"]})"),
                      ),
                      Text(
                        "₦${naira.format((it["quantity"] as int) * (it["unitPrice"] as double))}",
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                ),
              ),
              const Divider(height: 18),
            ],
            _previewRow("Materials Subtotal", naira.format(_materialsSubtotal)),
            _previewRow("Labour", naira.format(_parseNum(_labourCtrl))),
            _previewRow("Transport", naira.format(_parseNum(_transportCtrl))),
            _previewRow("Other", naira.format(_parseNum(_otherCtrl))),
            const Divider(height: 18),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  "Total Quotation",
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: FlowGuardTheme.navy,
                  ),
                ),
                Text(
                  "₦${naira.format(_quoteTotal)}",
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w900,
                    color: FlowGuardTheme.navy,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            ElevatedButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text(
                "Close Preview",
                maxLines: 1,
                softWrap: false,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _previewRow(String label, String amount) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: const TextStyle(color: FlowGuardTheme.mutedText)),
          Text("₦$amount", style: const TextStyle(fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }

  Widget _numField(String label, TextEditingController controller) {
    return TextField(
      controller: controller,
      keyboardType: TextInputType.number,
      onChanged: (_) => setState(() {}),
      decoration: InputDecoration(
        labelText: label,
        labelStyle: const TextStyle(fontSize: 12),
        isDense: true,
      ),
    );
  }
}

class _QuoteLineItemControllers {
  final TextEditingController nameCtrl = TextEditingController();
  final TextEditingController qtyCtrl = TextEditingController(text: "1");
  final TextEditingController priceCtrl = TextEditingController(text: "0");

  void dispose() {
    nameCtrl.dispose();
    qtyCtrl.dispose();
    priceCtrl.dispose();
  }
}

class _PlumberJobSkeleton extends StatelessWidget {
  const _PlumberJobSkeleton();

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: EdgeInsets.zero,
      children: [
        Container(height: 240, color: FlowGuardTheme.border),
        Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 200,
                height: 24,
                decoration: BoxDecoration(
                  color: FlowGuardTheme.border,
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              const SizedBox(height: 12),
              Container(
                width: 140,
                height: 14,
                decoration: BoxDecoration(
                  color: FlowGuardTheme.border,
                  borderRadius: BorderRadius.circular(6),
                ),
              ),
              const SizedBox(height: 20),
              Container(
                width: double.infinity,
                height: 48,
                decoration: BoxDecoration(
                  color: FlowGuardTheme.border,
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
