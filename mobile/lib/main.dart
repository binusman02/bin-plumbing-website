import "package:flutter/material.dart";
import "package:flowguard_plumbing/core/google_services.dart";
import "package:flowguard_plumbing/core/supabase_config.dart";
import "package:flowguard_plumbing/features/auth/splash_screen.dart";
import "package:flowguard_plumbing/theme/app_theme.dart";

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SupabaseConfig.initialize();
  // Never hold the first screen hostage to a permission prompt or a slow push-token request.
  await GoogleServicesBootstrap.initialize().timeout(
    const Duration(seconds: 5),
    onTimeout: () {},
  );
  runApp(const FlowGuardApp());
}

class FlowGuardApp extends StatelessWidget {
  const FlowGuardApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: "FlowGuard Plumbing",
      debugShowCheckedModeBanner: false,
      theme: FlowGuardTheme.light(),
      // Respect system font size but cap it so layouts never break.
      builder: (context, child) {
        final mq = MediaQuery.of(context);
        return MediaQuery(
          data: mq.copyWith(
            textScaler: mq.textScaler.clamp(
              minScaleFactor: 0.9,
              maxScaleFactor: 1.3,
            ),
          ),
          child: child ?? const SizedBox.shrink(),
        );
      },
      home: const SplashScreen(),
    );
  }
}
