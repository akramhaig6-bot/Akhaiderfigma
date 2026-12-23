import type { FingerprintPlatform } from '../engine/accountVaultLogic';

export interface FlagshipFingerprintPreset {
  name: string;
  platform: FingerprintPlatform;
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
  systemLangCode: string;
  langPack: string;
  langCode: string;
  timezone: string;
  paramsJson: string;
}

interface RawSpec {
  id: string;
  platform: FingerprintPlatform;
  model: string;
  sys: string;
  app: string;
  lang: string;
  pack: string;
  tz: string;
  brand: string;
  year: number;
  screen: string;
  arch: string;
}

const RAW_FLAGSHIP_SPECS: RawSpec[] = [
  // ===================== 45 Android Flagships =====================
  { id: '001', platform: 'Android', model: 'Samsung Galaxy S25 Ultra (SM-S938B)', sys: 'Android 15 (SDK 35)', app: '11.9.1', lang: 'ar', pack: 'android', tz: 'Asia/Riyadh', brand: 'Samsung', year: 2025, screen: '1440x3120', arch: 'arm64-v8a' },
  { id: '002', platform: 'Android', model: 'Samsung Galaxy S25 Ultra (SM-S938U)', sys: 'Android 15 (SDK 35)', app: '11.9.0', lang: 'en', pack: 'android', tz: 'America/New_York', brand: 'Samsung', year: 2025, screen: '1440x3120', arch: 'arm64-v8a' },
  { id: '003', platform: 'Android', model: 'Samsung Galaxy S25+ (SM-S936B)', sys: 'Android 15 (SDK 35)', app: '11.8.2', lang: 'ar', pack: 'android', tz: 'Asia/Dubai', brand: 'Samsung', year: 2025, screen: '1440x3120', arch: 'arm64-v8a' },
  { id: '004', platform: 'Android', model: 'Samsung Galaxy S25 Edge (SM-S937B)', sys: 'Android 15 (SDK 35)', app: '11.9.1', lang: 'ar', pack: 'android', tz: 'Africa/Cairo', brand: 'Samsung', year: 2025, screen: '1440x3120', arch: 'arm64-v8a' },
  { id: '005', platform: 'Android', model: 'Samsung Galaxy S25 (SM-S931B)', sys: 'Android 15 (SDK 35)', app: '11.8.0', lang: 'en', pack: 'android', tz: 'Europe/London', brand: 'Samsung', year: 2025, screen: '1080x2340', arch: 'arm64-v8a' },
  { id: '006', platform: 'Android', model: 'Samsung Galaxy S24 Ultra (SM-S928B)', sys: 'Android 15 (SDK 35)', app: '11.8.3', lang: 'ar', pack: 'android', tz: 'Asia/Kuwait', brand: 'Samsung', year: 2024, screen: '1440x3120', arch: 'arm64-v8a' },
  { id: '007', platform: 'Android', model: 'Samsung Galaxy S24 Ultra (SM-S928N)', sys: 'Android 14 (SDK 34)', app: '11.7.4', lang: 'en', pack: 'android', tz: 'Asia/Seoul', brand: 'Samsung', year: 2024, screen: '1440x3120', arch: 'arm64-v8a' },
  { id: '008', platform: 'Android', model: 'Samsung Galaxy S24+ (SM-S926B)', sys: 'Android 15 (SDK 35)', app: '11.8.1', lang: 'ar', pack: 'android', tz: 'Asia/Qatar', brand: 'Samsung', year: 2024, screen: '1440x3120', arch: 'arm64-v8a' },
  { id: '009', platform: 'Android', model: 'Samsung Galaxy Z Fold7 (SM-F966B)', sys: 'Android 16 (SDK 36)', app: '11.10.0', lang: 'ar', pack: 'android', tz: 'Asia/Riyadh', brand: 'Samsung', year: 2025, screen: '1968x2184', arch: 'arm64-v8a' },
  { id: '010', platform: 'Android', model: 'Samsung Galaxy Z Fold6 (SM-F956B)', sys: 'Android 15 (SDK 35)', app: '11.8.3', lang: 'en', pack: 'android', tz: 'Europe/Berlin', brand: 'Samsung', year: 2024, screen: '1856x2160', arch: 'arm64-v8a' },
  { id: '011', platform: 'Android', model: 'Samsung Galaxy Z Flip7 (SM-F766B)', sys: 'Android 16 (SDK 36)', app: '11.10.0', lang: 'ar', pack: 'android', tz: 'Asia/Dubai', brand: 'Samsung', year: 2025, screen: '1080x2520', arch: 'arm64-v8a' },
  { id: '012', platform: 'Android', model: 'Samsung Galaxy Z Flip6 (SM-F741B)', sys: 'Android 15 (SDK 35)', app: '11.7.4', lang: 'ar', pack: 'android', tz: 'Asia/Amman', brand: 'Samsung', year: 2024, screen: '1080x2640', arch: 'arm64-v8a' },
  { id: '013', platform: 'Android', model: 'Samsung Galaxy S24 FE (SM-S721B)', sys: 'Android 15 (SDK 35)', app: '11.7.2', lang: 'tr', pack: 'android', tz: 'Europe/Istanbul', brand: 'Samsung', year: 2024, screen: '1080x2340', arch: 'arm64-v8a' },
  { id: '014', platform: 'Android', model: 'Samsung Galaxy Tab S10 Ultra (SM-X920)', sys: 'Android 15 (SDK 35)', app: '11.8.3', lang: 'ar', pack: 'android', tz: 'Asia/Riyadh', brand: 'Samsung', year: 2024, screen: '1848x2960', arch: 'arm64-v8a' },
  { id: '015', platform: 'Android', model: 'Google Pixel 10 Pro XL', sys: 'Android 16 (SDK 36)', app: '11.10.0', lang: 'en', pack: 'android', tz: 'America/Los_Angeles', brand: 'Google', year: 2025, screen: '1344x2992', arch: 'arm64-v8a' },
  { id: '016', platform: 'Android', model: 'Google Pixel 10 Pro', sys: 'Android 16 (SDK 36)', app: '11.10.0', lang: 'en', pack: 'android', tz: 'America/Chicago', brand: 'Google', year: 2025, screen: '1280x2856', arch: 'arm64-v8a' },
  { id: '017', platform: 'Android', model: 'Google Pixel 10', sys: 'Android 16 (SDK 36)', app: '11.9.1', lang: 'en', pack: 'android', tz: 'Europe/London', brand: 'Google', year: 2025, screen: '1080x2424', arch: 'arm64-v8a' },
  { id: '018', platform: 'Android', model: 'Google Pixel 9 Pro XL', sys: 'Android 15 (SDK 35)', app: '11.9.0', lang: 'ar', pack: 'android', tz: 'Asia/Dubai', brand: 'Google', year: 2024, screen: '1344x2992', arch: 'arm64-v8a' },
  { id: '019', platform: 'Android', model: 'Google Pixel 9 Pro', sys: 'Android 15 (SDK 35)', app: '11.8.3', lang: 'en', pack: 'android', tz: 'Europe/Paris', brand: 'Google', year: 2024, screen: '1280x2856', arch: 'arm64-v8a' },
  { id: '020', platform: 'Android', model: 'Google Pixel 9 Pro Fold', sys: 'Android 15 (SDK 35)', app: '11.8.2', lang: 'en', pack: 'android', tz: 'America/Toronto', brand: 'Google', year: 2024, screen: '2076x2152', arch: 'arm64-v8a' },
  { id: '021', platform: 'Android', model: 'Google Pixel 9', sys: 'Android 15 (SDK 35)', app: '11.8.0', lang: 'de', pack: 'android', tz: 'Europe/Berlin', brand: 'Google', year: 2024, screen: '1080x2424', arch: 'arm64-v8a' },
  { id: '022', platform: 'Android', model: 'Google Pixel 8 Pro', sys: 'Android 15 (SDK 35)', app: '11.7.4', lang: 'ar', pack: 'android', tz: 'Africa/Cairo', brand: 'Google', year: 2023, screen: '1344x2992', arch: 'arm64-v8a' },
  { id: '023', platform: 'Android', model: 'Xiaomi 15 Ultra (25010PN30G)', sys: 'HyperOS 2.0 (Android 15)', app: '11.9.1', lang: 'ar', pack: 'android', tz: 'Asia/Riyadh', brand: 'Xiaomi', year: 2025, screen: '1440x3200', arch: 'arm64-v8a' },
  { id: '024', platform: 'Android', model: 'Xiaomi 15 Pro (24101PNB7C)', sys: 'HyperOS 2.0 (Android 15)', app: '11.8.3', lang: 'en', pack: 'android', tz: 'Asia/Singapore', brand: 'Xiaomi', year: 2024, screen: '1440x3200', arch: 'arm64-v8a' },
  { id: '025', platform: 'Android', model: 'Xiaomi 15 (24129PN74G)', sys: 'HyperOS 2.0 (Android 15)', app: '11.8.2', lang: 'ar', pack: 'android', tz: 'Asia/Baghdad', brand: 'Xiaomi', year: 2024, screen: '1200x2670', arch: 'arm64-v8a' },
  { id: '026', platform: 'Android', model: 'Xiaomi 14 Ultra (24030PN60G)', sys: 'HyperOS 2.0 (Android 15)', app: '11.8.1', lang: 'ar', pack: 'android', tz: 'Asia/Dubai', brand: 'Xiaomi', year: 2024, screen: '1440x3200', arch: 'arm64-v8a' },
  { id: '027', platform: 'Android', model: 'Xiaomi 14 Pro (23116PN5BC)', sys: 'HyperOS 2.0 (Android 15)', app: '11.7.4', lang: 'ru', pack: 'android', tz: 'Europe/Moscow', brand: 'Xiaomi', year: 2024, screen: '1440x3200', arch: 'arm64-v8a' },
  { id: '028', platform: 'Android', model: 'Xiaomi MIX Fold 4', sys: 'HyperOS 2.0 (Android 15)', app: '11.8.0', lang: 'en', pack: 'android', tz: 'Asia/Hong_Kong', brand: 'Xiaomi', year: 2024, screen: '2224x2488', arch: 'arm64-v8a' },
  { id: '029', platform: 'Android', model: 'OnePlus 13 (CPH2653)', sys: 'OxygenOS 15 (Android 15)', app: '11.9.1', lang: 'ar', pack: 'android', tz: 'Asia/Riyadh', brand: 'OnePlus', year: 2025, screen: '1440x3168', arch: 'arm64-v8a' },
  { id: '030', platform: 'Android', model: 'OnePlus 13R (CPH2645)', sys: 'OxygenOS 15 (Android 15)', app: '11.8.2', lang: 'en', pack: 'android', tz: 'Asia/Kolkata', brand: 'OnePlus', year: 2025, screen: '1264x2780', arch: 'arm64-v8a' },
  { id: '031', platform: 'Android', model: 'OnePlus 12 (CPH2581)', sys: 'OxygenOS 15 (Android 15)', app: '11.7.4', lang: 'en', pack: 'android', tz: 'Europe/Amsterdam', brand: 'OnePlus', year: 2024, screen: '1440x3168', arch: 'arm64-v8a' },
  { id: '032', platform: 'Android', model: 'OnePlus Open Apex', sys: 'OxygenOS 15 (Android 15)', app: '11.8.1', lang: 'en', pack: 'android', tz: 'America/New_York', brand: 'OnePlus', year: 2024, screen: '2268x2440', arch: 'arm64-v8a' },
  { id: '033', platform: 'Android', model: 'Vivo X200 Ultra', sys: 'OriginOS 5 (Android 15)', app: '11.9.0', lang: 'en', pack: 'android', tz: 'Asia/Shanghai', brand: 'Vivo', year: 2025, screen: '1440x3168', arch: 'arm64-v8a' },
  { id: '034', platform: 'Android', model: 'Vivo X200 Pro (V2413)', sys: 'Funtouch OS 15 (Android 15)', app: '11.8.3', lang: 'ar', pack: 'android', tz: 'Asia/Dubai', brand: 'Vivo', year: 2024, screen: '1260x2800', arch: 'arm64-v8a' },
  { id: '035', platform: 'Android', model: 'Vivo X100 Ultra', sys: 'OriginOS 5 (Android 15)', app: '11.7.4', lang: 'en', pack: 'android', tz: 'Asia/Bangkok', brand: 'Vivo', year: 2024, screen: '1440x3200', arch: 'arm64-v8a' },
  { id: '036', platform: 'Android', model: 'OPPO Find X8 Ultra', sys: 'ColorOS 15 (Android 15)', app: '11.9.1', lang: 'en', pack: 'android', tz: 'Asia/Singapore', brand: 'OPPO', year: 2025, screen: '1440x3168', arch: 'arm64-v8a' },
  { id: '037', platform: 'Android', model: 'OPPO Find X8 Pro (CPH2659)', sys: 'ColorOS 15 (Android 15)', app: '11.8.3', lang: 'ar', pack: 'android', tz: 'Asia/Riyadh', brand: 'OPPO', year: 2024, screen: '1264x2780', arch: 'arm64-v8a' },
  { id: '038', platform: 'Android', model: 'OPPO Find N5', sys: 'ColorOS 15 (Android 15)', app: '11.9.0', lang: 'en', pack: 'android', tz: 'Asia/Kuala_Lumpur', brand: 'OPPO', year: 2025, screen: '2248x2480', arch: 'arm64-v8a' },
  { id: '039', platform: 'Android', model: 'HONOR Magic7 Pro (PTP-N49)', sys: 'MagicOS 9.0 (Android 15)', app: '11.9.0', lang: 'ar', pack: 'android', tz: 'Asia/Riyadh', brand: 'HONOR', year: 2025, screen: '1280x2800', arch: 'arm64-v8a' },
  { id: '040', platform: 'Android', model: 'HONOR Magic V3 (FCP-N49)', sys: 'MagicOS 9.0 (Android 15)', app: '11.8.2', lang: 'ar', pack: 'android', tz: 'Asia/Dubai', brand: 'HONOR', year: 2024, screen: '2156x2344', arch: 'arm64-v8a' },
  { id: '041', platform: 'Android', model: 'HUAWEI Pura 70 Ultra (HBP-LX9)', sys: 'EMUI 14.2 (Android 12)', app: '11.8.1', lang: 'ar', pack: 'android', tz: 'Asia/Riyadh', brand: 'HUAWEI', year: 2024, screen: '1260x2844', arch: 'arm64-v8a' },
  { id: '042', platform: 'Android', model: 'Sony Xperia 1 VII (XQ-FS54)', sys: 'Android 15 (SDK 35)', app: '11.9.0', lang: 'en', pack: 'android', tz: 'Asia/Tokyo', brand: 'Sony', year: 2025, screen: '1080x2340', arch: 'arm64-v8a' },
  { id: '043', platform: 'Android', model: 'ASUS ROG Phone 9 Pro (AI2501)', sys: 'Android 15 (SDK 35)', app: '11.8.3', lang: 'en', pack: 'android', tz: 'Europe/Warsaw', brand: 'ASUS', year: 2025, screen: '1080x2400', arch: 'arm64-v8a' },
  { id: '044', platform: 'Android', model: 'Nothing Phone (3)', sys: 'Nothing OS 3.5 (Android 15)', app: '11.9.1', lang: 'en', pack: 'android', tz: 'Europe/London', brand: 'Nothing', year: 2025, screen: '1260x2800', arch: 'arm64-v8a' },
  { id: '045', platform: 'Android', model: 'REDMAGIC 10 Pro (NX789J)', sys: 'RedMagic OS 10 (Android 15)', app: '11.8.2', lang: 'ar', pack: 'android', tz: 'Africa/Cairo', brand: 'ZTE', year: 2025, screen: '1216x2688', arch: 'arm64-v8a' },

  // ===================== 25 iOS / iPadOS Flagships =====================
  { id: '046', platform: 'iOS', model: 'iPhone 17 Pro Max (iPhone18,2)', sys: 'iOS 26.0', app: '11.10.0', lang: 'ar', pack: 'ios', tz: 'Asia/Riyadh', brand: 'Apple', year: 2025, screen: '1320x2868', arch: 'arm64e' },
  { id: '047', platform: 'iOS', model: 'iPhone 17 Pro Max (iPhone18,2)', sys: 'iOS 26.0.1', app: '11.10.0', lang: 'en', pack: 'ios', tz: 'America/New_York', brand: 'Apple', year: 2025, screen: '1320x2868', arch: 'arm64e' },
  { id: '048', platform: 'iOS', model: 'iPhone 17 Pro (iPhone18,1)', sys: 'iOS 26.0', app: '11.10.0', lang: 'ar', pack: 'ios', tz: 'Asia/Dubai', brand: 'Apple', year: 2025, screen: '1206x2622', arch: 'arm64e' },
  { id: '049', platform: 'iOS', model: 'iPhone 17 Air (iPhone18,4)', sys: 'iOS 26.0', app: '11.9.1', lang: 'ar', pack: 'ios', tz: 'Asia/Kuwait', brand: 'Apple', year: 2025, screen: '1260x2736', arch: 'arm64e' },
  { id: '050', platform: 'iOS', model: 'iPhone 17 (iPhone18,3)', sys: 'iOS 26.0', app: '11.9.1', lang: 'en', pack: 'ios', tz: 'Europe/London', brand: 'Apple', year: 2025, screen: '1179x2556', arch: 'arm64e' },
  { id: '051', platform: 'iOS', model: 'iPhone 16 Pro Max (iPhone17,2)', sys: 'iOS 18.5', app: '11.9.1', lang: 'ar', pack: 'ios', tz: 'Asia/Riyadh', brand: 'Apple', year: 2024, screen: '1320x2868', arch: 'arm64e' },
  { id: '052', platform: 'iOS', model: 'iPhone 16 Pro Max (iPhone17,2)', sys: 'iOS 18.4.1', app: '11.9.0', lang: 'en', pack: 'ios', tz: 'Europe/Paris', brand: 'Apple', year: 2024, screen: '1320x2868', arch: 'arm64e' },
  { id: '053', platform: 'iOS', model: 'iPhone 16 Pro Max (iPhone17,2)', sys: 'iOS 18.5', app: '11.9.1', lang: 'ar', pack: 'ios', tz: 'Africa/Cairo', brand: 'Apple', year: 2024, screen: '1320x2868', arch: 'arm64e' },
  { id: '054', platform: 'iOS', model: 'iPhone 16 Pro (iPhone17,1)', sys: 'iOS 18.5', app: '11.9.1', lang: 'ar', pack: 'ios', tz: 'Asia/Dubai', brand: 'Apple', year: 2024, screen: '1206x2622', arch: 'arm64e' },
  { id: '055', platform: 'iOS', model: 'iPhone 16 Pro (iPhone17,1)', sys: 'iOS 18.4', app: '11.8.3', lang: 'en', pack: 'ios', tz: 'America/Los_Angeles', brand: 'Apple', year: 2024, screen: '1206x2622', arch: 'arm64e' },
  { id: '056', platform: 'iOS', model: 'iPhone 16 Plus (iPhone17,4)', sys: 'iOS 18.4.1', app: '11.8.2', lang: 'ar', pack: 'ios', tz: 'Asia/Qatar', brand: 'Apple', year: 2024, screen: '1290x2796', arch: 'arm64e' },
  { id: '057', platform: 'iOS', model: 'iPhone 16 (iPhone17,3)', sys: 'iOS 18.5', app: '11.9.0', lang: 'en', pack: 'ios', tz: 'Europe/Berlin', brand: 'Apple', year: 2024, screen: '1179x2556', arch: 'arm64e' },
  { id: '058', platform: 'iOS', model: 'iPhone 16e (iPhone17,5)', sys: 'iOS 18.4.1', app: '11.8.3', lang: 'ar', pack: 'ios', tz: 'Asia/Amman', brand: 'Apple', year: 2025, screen: '1170x2532', arch: 'arm64e' },
  { id: '059', platform: 'iOS', model: 'iPhone 15 Pro Max (iPhone16,2)', sys: 'iOS 18.5', app: '11.9.1', lang: 'ar', pack: 'ios', tz: 'Asia/Riyadh', brand: 'Apple', year: 2023, screen: '1290x2796', arch: 'arm64e' },
  { id: '060', platform: 'iOS', model: 'iPhone 15 Pro Max (iPhone16,2)', sys: 'iOS 18.3.2', app: '11.8.0', lang: 'en', pack: 'ios', tz: 'Europe/Madrid', brand: 'Apple', year: 2023, screen: '1290x2796', arch: 'arm64e' },
  { id: '061', platform: 'iOS', model: 'iPhone 15 Pro (iPhone16,1)', sys: 'iOS 18.4.1', app: '11.8.3', lang: 'ar', pack: 'ios', tz: 'Asia/Bahrain', brand: 'Apple', year: 2023, screen: '1179x2556', arch: 'arm64e' },
  { id: '062', platform: 'iOS', model: 'iPhone 15 Plus (iPhone15,5)', sys: 'iOS 18.4', app: '11.8.1', lang: 'ar', pack: 'ios', tz: 'Asia/Muscat', brand: 'Apple', year: 2023, screen: '1290x2796', arch: 'arm64e' },
  { id: '063', platform: 'iOS', model: 'iPhone 15 (iPhone15,4)', sys: 'iOS 18.5', app: '11.8.3', lang: 'fr', pack: 'ios', tz: 'Africa/Casablanca', brand: 'Apple', year: 2023, screen: '1179x2556', arch: 'arm64e' },
  { id: '064', platform: 'iOS', model: 'iPhone 14 Pro Max (iPhone15,3)', sys: 'iOS 18.4.1', app: '11.8.2', lang: 'ar', pack: 'ios', tz: 'Asia/Riyadh', brand: 'Apple', year: 2022, screen: '1290x2796', arch: 'arm64e' },
  { id: '065', platform: 'iOS', model: 'iPhone 14 Pro (iPhone15,2)', sys: 'iOS 18.3.2', app: '11.7.4', lang: 'en', pack: 'ios', tz: 'Europe/Istanbul', brand: 'Apple', year: 2022, screen: '1179x2556', arch: 'arm64e' },
  { id: '066', platform: 'iOS', model: 'iPad Pro 13-inch M4 (iPad16,5)', sys: 'iPadOS 18.5', app: '11.9.1', lang: 'ar', pack: 'ios', tz: 'Asia/Riyadh', brand: 'Apple', year: 2024, screen: '2064x2752', arch: 'arm64e' },
  { id: '067', platform: 'iOS', model: 'iPad Pro 11-inch M4 (iPad16,3)', sys: 'iPadOS 18.4.1', app: '11.8.3', lang: 'en', pack: 'ios', tz: 'America/Chicago', brand: 'Apple', year: 2024, screen: '1668x2420', arch: 'arm64e' },
  { id: '068', platform: 'iOS', model: 'iPad Air 13-inch M3 (iPad15,5)', sys: 'iPadOS 18.4.1', app: '11.8.3', lang: 'ar', pack: 'ios', tz: 'Asia/Dubai', brand: 'Apple', year: 2025, screen: '2048x2732', arch: 'arm64e' },
  { id: '069', platform: 'iOS', model: 'iPad Air 11-inch M3 (iPad15,3)', sys: 'iPadOS 18.5', app: '11.9.0', lang: 'en', pack: 'ios', tz: 'Europe/London', brand: 'Apple', year: 2025, screen: '1640x2360', arch: 'arm64e' },
  { id: '070', platform: 'iOS', model: 'iPad mini 7 A17 Pro (iPad16,1)', sys: 'iPadOS 18.4.1', app: '11.8.2', lang: 'ar', pack: 'ios', tz: 'Africa/Cairo', brand: 'Apple', year: 2024, screen: '1488x2266', arch: 'arm64e' },

  // ===================== 12 macOS Flagships =====================
  { id: '071', platform: 'macOS', model: 'MacBook Pro 16" M4 Max (Mac16,5)', sys: 'macOS 15.4 Sequoia', app: '11.9.1', lang: 'ar', pack: 'macos', tz: 'Asia/Riyadh', brand: 'Apple', year: 2024, screen: '3456x2234', arch: 'arm64' },
  { id: '072', platform: 'macOS', model: 'MacBook Pro 14" M4 Pro (Mac16,8)', sys: 'macOS 15.4 Sequoia', app: '11.9.1', lang: 'en', pack: 'macos', tz: 'America/New_York', brand: 'Apple', year: 2024, screen: '3024x1964', arch: 'arm64' },
  { id: '073', platform: 'macOS', model: 'MacBook Pro 14" M4 (Mac16,1)', sys: 'macOS 15.3.2 Sequoia', app: '11.8.3', lang: 'ar', pack: 'macos', tz: 'Asia/Dubai', brand: 'Apple', year: 2024, screen: '3024x1964', arch: 'arm64' },
  { id: '074', platform: 'macOS', model: 'MacBook Pro 16" M3 Max (Mac15,9)', sys: 'macOS 15.3 Sequoia', app: '11.8.2', lang: 'en', pack: 'macos', tz: 'Europe/London', brand: 'Apple', year: 2023, screen: '3456x2234', arch: 'arm64' },
  { id: '075', platform: 'macOS', model: 'MacBook Pro 14" M3 Pro (Mac15,6)', sys: 'macOS 15.4 Sequoia', app: '11.9.0', lang: 'ar', pack: 'macos', tz: 'Asia/Kuwait', brand: 'Apple', year: 2023, screen: '3024x1964', arch: 'arm64' },
  { id: '076', platform: 'macOS', model: 'MacBook Air 15" M4 (Mac16,13)', sys: 'macOS 15.4 Sequoia', app: '11.9.1', lang: 'ar', pack: 'macos', tz: 'Asia/Riyadh', brand: 'Apple', year: 2025, screen: '2880x1864', arch: 'arm64' },
  { id: '077', platform: 'macOS', model: 'MacBook Air 13" M4 (Mac16,12)', sys: 'macOS 15.4 Sequoia', app: '11.9.1', lang: 'en', pack: 'macos', tz: 'America/Los_Angeles', brand: 'Apple', year: 2025, screen: '2560x1664', arch: 'arm64' },
  { id: '078', platform: 'macOS', model: 'MacBook Air 15" M3 (Mac15,13)', sys: 'macOS 15.3.1 Sequoia', app: '11.8.1', lang: 'en', pack: 'macos', tz: 'Europe/Berlin', brand: 'Apple', year: 2024, screen: '2880x1864', arch: 'arm64' },
  { id: '079', platform: 'macOS', model: 'MacBook Air 13" M3 (Mac15,12)', sys: 'macOS 15.3.2 Sequoia', app: '11.8.2', lang: 'ar', pack: 'macos', tz: 'Africa/Cairo', brand: 'Apple', year: 2024, screen: '2560x1664', arch: 'arm64' },
  { id: '080', platform: 'macOS', model: 'iMac 24" M4 (Mac16,3)', sys: 'macOS 15.4 Sequoia', app: '11.9.0', lang: 'en', pack: 'macos', tz: 'Europe/Paris', brand: 'Apple', year: 2024, screen: '4480x2520', arch: 'arm64' },
  { id: '081', platform: 'macOS', model: 'Mac Studio M4 Max (Mac16,9)', sys: 'macOS 15.4 Sequoia', app: '11.9.1', lang: 'en', pack: 'macos', tz: 'America/Toronto', brand: 'Apple', year: 2025, screen: '5120x2880', arch: 'arm64' },
  { id: '082', platform: 'macOS', model: 'Mac mini M4 Pro (Mac16,11)', sys: 'macOS 15.4 Sequoia', app: '11.9.0', lang: 'ar', pack: 'macos', tz: 'Asia/Dubai', brand: 'Apple', year: 2024, screen: '3840x2160', arch: 'arm64' },

  // ===================== 12 Desktop (Windows 11 / Linux) Flagships =====================
  { id: '083', platform: 'Desktop', model: 'Dell XPS 16 9640', sys: 'Windows 11 24H2 x64', app: '5.12.3 x64', lang: 'ar', pack: 'tdesktop', tz: 'Asia/Riyadh', brand: 'Dell', year: 2024, screen: '3840x2400', arch: 'x64' },
  { id: '084', platform: 'Desktop', model: 'Dell XPS 14 9440', sys: 'Windows 11 24H2 x64', app: '5.12.3 x64', lang: 'en', pack: 'tdesktop', tz: 'America/New_York', brand: 'Dell', year: 2024, screen: '3200x2000', arch: 'x64' },
  { id: '085', platform: 'Desktop', model: 'Lenovo ThinkPad X1 Carbon Gen 13', sys: 'Windows 11 24H2 x64', app: '5.12.3 x64', lang: 'en', pack: 'tdesktop', tz: 'Europe/London', brand: 'Lenovo', year: 2025, screen: '2880x1800', arch: 'x64' },
  { id: '086', platform: 'Desktop', model: 'Lenovo ThinkPad Z16 Gen 2', sys: 'Windows 11 24H2 x64', app: '5.11.1 x64', lang: 'ar', pack: 'tdesktop', tz: 'Asia/Dubai', brand: 'Lenovo', year: 2024, screen: '3840x2400', arch: 'x64' },
  { id: '087', platform: 'Desktop', model: 'Microsoft Surface Laptop 7 15"', sys: 'Windows 11 24H2 ARM64', app: '5.12.3 ARM64', lang: 'en', pack: 'tdesktop', tz: 'America/Seattle', brand: 'Microsoft', year: 2024, screen: '2496x1664', arch: 'arm64' },
  { id: '088', platform: 'Desktop', model: 'Microsoft Surface Pro 11 OLED', sys: 'Windows 11 24H2 ARM64', app: '5.12.2 ARM64', lang: 'ar', pack: 'tdesktop', tz: 'Asia/Riyadh', brand: 'Microsoft', year: 2024, screen: '2880x1920', arch: 'arm64' },
  { id: '089', platform: 'Desktop', model: 'ASUS ROG Zephyrus G16 (2025)', sys: 'Windows 11 24H2 x64', app: '5.12.3 x64', lang: 'ar', pack: 'tdesktop', tz: 'Africa/Cairo', brand: 'ASUS', year: 2025, screen: '2560x1600', arch: 'x64' },
  { id: '090', platform: 'Desktop', model: 'ASUS ProArt P16 H7606', sys: 'Windows 11 24H2 x64', app: '5.12.1 x64', lang: 'en', pack: 'tdesktop', tz: 'Europe/Berlin', brand: 'ASUS', year: 2024, screen: '3840x2400', arch: 'x64' },
  { id: '091', platform: 'Desktop', model: 'Razer Blade 16 OLED (2025)', sys: 'Windows 11 24H2 x64', app: '5.12.3 x64', lang: 'en', pack: 'tdesktop', tz: 'America/Los_Angeles', brand: 'Razer', year: 2025, screen: '2560x1600', arch: 'x64' },
  { id: '092', platform: 'Desktop', model: 'HP Spectre x360 14 (2024)', sys: 'Windows 11 24H2 x64', app: '5.11.1 x64', lang: 'ar', pack: 'tdesktop', tz: 'Asia/Kuwait', brand: 'HP', year: 2024, screen: '2880x1800', arch: 'x64' },
  { id: '093', platform: 'Desktop', model: 'Framework Laptop 16 (Arch Linux)', sys: 'Linux Kernel 6.13 x64', app: '5.12.3 x64', lang: 'en', pack: 'tdesktop', tz: 'Europe/Amsterdam', brand: 'Framework', year: 2024, screen: '2560x1600', arch: 'x64' },
  { id: '094', platform: 'Desktop', model: 'System76 Oryx Pro (Ubuntu 24.04)', sys: 'Ubuntu 24.04.2 LTS', app: '5.12.3 x64', lang: 'en', pack: 'tdesktop', tz: 'America/Denver', brand: 'System76', year: 2024, screen: '2560x1440', arch: 'x64' },

  // ===================== 6 Web Flagships =====================
  { id: '095', platform: 'Web', model: 'Chrome 134 (Windows 11 24H2)', sys: 'Windows 11', app: '2.2 K', lang: 'ar', pack: 'webk', tz: 'Asia/Riyadh', brand: 'Google Chrome', year: 2025, screen: '2560x1440', arch: 'x64' },
  { id: '096', platform: 'Web', model: 'Chrome 134 (macOS Sequoia 15.4)', sys: 'macOS 15.4', app: '10.9.34 A', lang: 'en', pack: 'weba', tz: 'America/New_York', brand: 'Google Chrome', year: 2025, screen: '1728x1117', arch: 'arm64' },
  { id: '097', platform: 'Web', model: 'Safari 18.4 (macOS Sequoia 15.4)', sys: 'macOS 15.4', app: '2.2 K', lang: 'ar', pack: 'webk', tz: 'Asia/Dubai', brand: 'Apple Safari', year: 2025, screen: '1512x982', arch: 'arm64' },
  { id: '098', platform: 'Web', model: 'Microsoft Edge 134 (Windows 11)', sys: 'Windows 11', app: '10.9.34 A', lang: 'ar', pack: 'weba', tz: 'Africa/Cairo', brand: 'Microsoft Edge', year: 2025, screen: '1920x1080', arch: 'x64' },
  { id: '099', platform: 'Web', model: 'Firefox 136 (Windows 11 24H2)', sys: 'Windows 11', app: '2.2 K', lang: 'en', pack: 'webk', tz: 'Europe/London', brand: 'Mozilla Firefox', year: 2025, screen: '2560x1440', arch: 'x64' },
  { id: '100', platform: 'Web', model: 'Brave 1.76 (macOS Sequoia 15.4)', sys: 'macOS 15.4', app: '10.9.34 A', lang: 'en', pack: 'weba', tz: 'Europe/Berlin', brand: 'Brave', year: 2025, screen: '1920x1200', arch: 'arm64' },
];

export const FLAGSHIP_FINGERPRINT_PRESETS: FlagshipFingerprintPreset[] = RAW_FLAGSHIP_SPECS.map((s) => {
  const shortModel = s.model.replace(/\s*\([^)]*\)\s*/g, '').trim();
  return {
    name: `${s.id} · ${shortModel} (${s.lang.toUpperCase()})`,
    platform: s.platform,
    deviceModel: s.model,
    systemVersion: s.sys,
    appVersion: s.app,
    systemLangCode: s.lang,
    langPack: s.pack,
    langCode: s.lang,
    timezone: s.tz,
    paramsJson: JSON.stringify({
      brand: s.brand,
      year: s.year,
      tier: 'flagship',
      screen: s.screen,
      arch: s.arch,
    }),
  };
});
