import React, { useState, useEffect, useRef } from "react";
import { 
  Plus, 
  Trash2, 
  RefreshCw, 
  Bell, 
  CheckCircle, 
  AlertTriangle, 
  XCircle, 
  ExternalLink, 
  Volume2, 
  Settings, 
  Info, 
  TrendingUp, 
  Play, 
  BellRing,
  AlertCircle,
  FileText,
  Activity,
  Cpu,
  ShieldCheck,
  Download,
  Search,
  X,
  ArrowRight
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { initializeApp } from "firebase/app";
import { 
  getFirestore, 
  collection, 
  onSnapshot, 
  addDoc, 
  deleteDoc, 
  doc, 
  orderBy, 
  query,
  updateDoc
} from "firebase/firestore";

// Import firebase config directly from root
import firebaseConfig from "../firebase-applet-config.json";

// Initialize Firebase
const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp, (firebaseConfig as any).firestoreDatabaseId || "(default)");

interface Product {
  id: string;
  productName: string;
  sourceUrl: string;
  status: "available" | "out_of_stock" | "checking" | "error";
  lastChecked?: string;
  createdAt?: string;
  customKeywords?: string;
}

interface AlertLog {
  id: string;
  productId: string;
  productName: string;
  sourceUrl: string;
  type: string;
  message: string;
  timestamp: string;
  read: boolean;
}

export default function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [alerts, setAlerts] = useState<AlertLog[]>([]);
  
  // UI Inputs
  const [productName, setProductName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [customKeywords, setCustomKeywords] = useState("");
  
  // App Settings / States
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [notificationsGranted, setNotificationsGranted] = useState(false);
  const [filter, setFilter] = useState<"all" | "available" | "out_of_stock" | "error">("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [isUnavailablePageOpen, setIsUnavailablePageOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkingAll, setCheckingAll] = useState(false);
  const [checkingItemId, setCheckingItemId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Keep-alive and wake-lock states
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [keepAliveActive, setKeepAliveActive] = useState(false);
  
  const wakeLockRef = useRef<any>(null);
  const keepAliveIntervalRef = useRef<any>(null);

  // PWA install states
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isAppInstalled, setIsAppInstalled] = useState(false);

  // Custom confirmation modal state
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
    confirmText?: string;
    cancelText?: string;
    isDanger?: boolean;
  }>({
    isOpen: false,
    title: "",
    message: "",
    onConfirm: () => {},
    confirmText: "تأكيد",
    cancelText: "إلغاء",
    isDanger: false
  });

  const requestConfirmation = (
    title: string,
    message: string,
    onConfirm: () => void,
    isDanger = false,
    confirmText = "تأكيد",
    cancelText = "تراجع"
  ) => {
    setConfirmModal({
      isOpen: true,
      title,
      message,
      onConfirm: () => {
        onConfirm();
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      },
      confirmText,
      cancelText,
      isDanger
    });
  };

  // Sound generator using Web Audio API (Siren beep sound)
  const playAlarmSound = () => {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      
      const ctx = new AudioContextClass();
      const now = ctx.currentTime;
      
      // Siren sound consisting of alternating high/low piercing pitches
      for (let i = 0; i < 3; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        
        // Pitch shift
        const start = now + i * 0.5;
        osc.frequency.setValueAtTime(950, start);
        osc.frequency.exponentialRampToValueAtTime(550, start + 0.4);
        
        gain.gain.setValueAtTime(0.35, start);
        gain.gain.linearRampToValueAtTime(0.01, start + 0.45);
        
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.45);
      }
    } catch (e) {
      console.error("Failed to play notification audio:", e);
    }
  };

  // Trigger system notification
  const sendSystemNotification = (title: string, body: string) => {
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(title, {
        body,
        icon: "https://cdn-icons-png.flaticon.com/512/564/564619.png",
        dir: "rtl"
      });
    }
  };

  // Test sound & notifications
  const handleTestNotification = async () => {
    playAlarmSound();
    
    if ("Notification" in window) {
      if (Notification.permission === "granted") {
        sendSystemNotification("إشعار تجريبي 🔔", "صوت التنبيه والاشعارات تعمل بنجاح لمتجر أم روح!");
      } else {
        const permission = await Notification.requestPermission();
        if (permission === "granted") {
          setNotificationsGranted(true);
          sendSystemNotification("إشعار تجريبي 🔔", "صوت التنبيه والاشعارات تعمل بنجاح لمتجر أم روح!");
        } else {
          alert("الرجاء تفعيل إشعارات المتصفح حتى تتمكن من تلقي الإنذارات!");
        }
      }
    }

    // Hit the server to add a mock alert in Firestore as a visual test too
    try {
      await fetch("/api/trigger-test-alert", { method: "POST" });
      showSuccess("تم إضافة تنبيه تجريبي بنجاح في سجل الإشعارات!");
    } catch (err) {
      console.error("Test alert endpoint fail:", err);
    }
  };

  // Request browser notification permission
  const requestNotificationPermission = async () => {
    if ("Notification" in window) {
      const permission = await Notification.requestPermission();
      setNotificationsGranted(permission === "granted");
    }
  };

  // Request Wake Lock
  const requestWakeLock = async () => {
    if ('wakeLock' in navigator) {
      try {
        const lock = await navigator.wakeLock.request('screen');
        wakeLockRef.current = lock;
        setWakeLockActive(true);
        console.log('Screen Wake Lock acquired');
        
        lock.addEventListener('release', () => {
          console.log('Screen Wake Lock released');
          setWakeLockActive(false);
        });
      } catch (err: any) {
        console.warn('Failed to acquire wake lock:', err.message);
      }
    }
  };

  // Release Wake Lock
  const releaseWakeLock = async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
        setWakeLockActive(false);
      } catch (err: any) {
        console.error('Failed to release wake lock:', err.message);
      }
    }
  };

  // Toggle Wake Lock Mode
  const toggleWakeLock = async () => {
    if (wakeLockActive) {
      await releaseWakeLock();
      showSuccess("تم إيقاف ميزة منع نوم الشاشة. قد يدخل الهاتف في وضع السكون الآن.");
    } else {
      if (!('wakeLock' in navigator)) {
        showError("عذراً، متصفحك لا يدعم ميزة منع نوم الشاشة (Wake Lock). يرجى استخدام متصفح حديث مثل Chrome أو Safari.");
        return;
      }
      await requestWakeLock();
      showSuccess("تم تفعيل وضع إبقاء الشاشة نشطة بنجاح! 📱💡 لن يدخل الهاتف في وضع السكون طالما هذه الصفحة مفتوحة.");
    }
  };

  // Silent audio generator to keep Web Audio alive in background
  const playSilentBuffer = () => {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      const ctx = new AudioContextClass();
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch (e) {
      console.warn("Heartbeat tick skipped:", e);
    }
  };

  // Toggle Background Keep-Alive Audio pulse
  const toggleKeepAlive = () => {
    if (keepAliveActive) {
      if (keepAliveIntervalRef.current) {
        clearInterval(keepAliveIntervalRef.current);
        keepAliveIntervalRef.current = null;
      }
      setKeepAliveActive(false);
      showSuccess("تم إيقاف معزز الصوت بالخلفية.");
    } else {
      setKeepAliveActive(true);
      showSuccess("تم تفعيل نبضات الخلفية بنجاح 🎵! سيقوم التطبيق بإصدار إشارة صامتة كل 15 ثانية لمنع تعليق الصوت.");
      playSilentBuffer();
      keepAliveIntervalRef.current = setInterval(() => {
        playSilentBuffer();
      }, 15000);
    }
  };

  // Auto-resume wake lock on tab visibility change
  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (wakeLockActive && document.visibilityState === 'visible' && !wakeLockRef.current) {
        await requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [wakeLockActive]);

  // Clean up wake-lock and keep-alive intervals on unmount
  useEffect(() => {
    return () => {
      if (keepAliveIntervalRef.current) {
        clearInterval(keepAliveIntervalRef.current);
      }
      if (wakeLockRef.current) {
        wakeLockRef.current.release();
      }
    };
  }, []);

  useEffect(() => {
    if ("Notification" in window) {
      setNotificationsGranted(Notification.permission === "granted");
    }
  }, []);

  // PWA installation logic
  useEffect(() => {
    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
      console.log("'beforeinstallprompt' event was fired and saved.");
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // Check if app is already running in standalone mode
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
    if (isStandalone) {
      setIsAppInstalled(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) {
      showError("عذراً، لم يتم تهيئة معالج التثبيت التلقائي بعد. قد يكون التطبيق ثُبِّت بالفعل، أو أن متصفحك لا يدعم التثبيت المباشر. يمكنك تثبيته يدوياً بالضغط على زر خيارات المتصفح (⋮) ثم 'إضافة للشاشة الرئيسية' أو 'تثبيت التطبيق'.");
      return;
    }
    try {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      console.log(`User response to the install prompt: ${outcome}`);
      if (outcome === 'accepted') {
        showSuccess("رائع! جاري تثبيت حارس المخزون كتطبيق مستقل على جهازك. 📱✨");
        setIsAppInstalled(true);
        setDeferredPrompt(null);
      }
    } catch (err: any) {
      showError("فشل بدء التثبيت التلقائي: " + err.message);
    }
  };

  // Listen to products real-time
  useEffect(() => {
    const productsQuery = query(collection(db, "products"), orderBy("createdAt", "desc"));
    const unsubscribe = onSnapshot(productsQuery, (snapshot) => {
      const list: Product[] = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() } as Product);
      });
      setProducts(list);
    }, (error) => {
      console.error("Firestore products read fail:", error);
    });

    return () => unsubscribe();
  }, []);

  // Track if we have completed our first load of alerts
  const isFirstAlertLoad = useRef(true);

  // Listen to alerts real-time and trigger alarms
  useEffect(() => {
    const alertsQuery = query(collection(db, "alerts"), orderBy("timestamp", "desc"));
    const unsubscribe = onSnapshot(alertsQuery, (snapshot) => {
      const list: AlertLog[] = [];
      let hasNewOutofStock = false;
      let lastAlertMsg = "";

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        list.push({ id: docSnap.id, ...data } as AlertLog);
        
        // If there's an unread out_of_stock alert
        if (!data.read && data.type === "out_of_stock") {
          hasNewOutofStock = true;
          lastAlertMsg = data.productName;
        }
      });

      setAlerts(list);

      // Trigger alarms only for new updates AFTER the initial load is completed
      if (!isFirstAlertLoad.current) {
        if (hasNewOutofStock) {
          if (audioEnabled) {
            playAlarmSound();
          }
          sendSystemNotification(
            "⚠️ تنبيه حذف منتج - متجر أم روح",
            `انتبه! تم رصد حذف أو نفاد كمية الصنف: [${lastAlertMsg}] من التطبيق الأصلي. يجب حذفه من متجرك فورا!`
          );
        }
      } else {
        isFirstAlertLoad.current = false;
      }
    }, (error) => {
      console.error("Firestore alerts read fail:", error);
    });

    return () => unsubscribe();
  }, [audioEnabled]);

  // Helper messages
  const showSuccess = (msg: string) => {
    setSuccessMessage(msg);
    setTimeout(() => setSuccessMessage(null), 5000);
  };

  const showError = (msg: string) => {
    setErrorMessage(msg);
    setTimeout(() => setErrorMessage(null), 6000);
  };

  // Add a product
  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    let cleanedUrl = sourceUrl.trim();
    // Extract actual HTTP/HTTPS URL from raw or copied text (such as "EasyFavehttps://...")
    const extracted = cleanedUrl.match(/https?:\/\/[^\s]+/i);
    if (extracted) {
      cleanedUrl = extracted[0];
    } else if (cleanedUrl && !cleanedUrl.match(/^[a-zA-Z]+:\/\//)) {
      cleanedUrl = "https://" + cleanedUrl;
    }

    if (!productName.trim() || !cleanedUrl) {
      showError("الرجاء ملء اسم المنتج والرابط بشكل صحيح.");
      return;
    }

    try {
      new URL(cleanedUrl);
    } catch (_) {
      showError("الرابط المدخل غير صالح. تأكد من إدخال الرابط كاملاً.");
      return;
    }

    setSubmitting(true);
    try {
      const productsRef = collection(db, "products");
      await addDoc(productsRef, {
        productName: productName.trim(),
        sourceUrl: cleanedUrl,
        status: "checking", // starts with checking
        createdAt: new Date().toISOString(),
        lastChecked: new Date().toISOString(),
        customKeywords: customKeywords.trim()
      });

      setProductName("");
      setSourceUrl("");
      setCustomKeywords("");
      showSuccess("تم إضافة المنتج وبدء الفحص الأولي بنجاح! 🎉");
    } catch (err: any) {
      console.error("Error adding product:", err);
      showError("حدث خطأ أثناء حفظ المنتج في فايربيس: " + err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Manual Trigger for a single product
  const checkSingleProduct = async (productId: string) => {
    setCheckingItemId(productId);
    try {
      const response = await fetch(`/api/check-item/${productId}`, {
        method: "POST"
      });
      const data = await response.json();
      if (data.success) {
        if (data.status === "out_of_stock") {
          showError(`المنتج غير متوفر حالياً! تم العثور على مؤشر نفاد الكمية.`);
        } else if (data.status === "available") {
          showSuccess("تم التحقق بنجاح والمنتج متوفر ونشط! 🟢");
        } else {
          showError("تم التحقق لكن حدث خطأ أثناء فحص الرابط: " + data.message);
        }
      } else {
        showError("فشل الفحص: " + data.error);
      }
    } catch (err: any) {
      showError("خطأ في الاتصال بالخادم: " + err.message);
    } finally {
      setCheckingItemId(null);
    }
  };

  // Manual Trigger to check all products
  const checkAllMonitoredProducts = async () => {
    setCheckingAll(true);
    try {
      const response = await fetch("/api/check-all", {
        method: "POST"
      });
      const data = await response.json();
      if (data.success) {
        showSuccess(
          `اكتمل فحص جميع المنتجات! متوفر: ${data.results.available} | نفدت الكمية: ${data.results.outOfStock} | أخطاء: ${data.results.error}`
        );
      } else {
        showError("حدث خطأ أثناء الفحص الشامل: " + data.error);
      }
    } catch (err: any) {
      showError("خطأ في الاتصال بالخادم: " + err.message);
    } finally {
      setCheckingAll(false);
    }
  };

  // Delete product manually
  const handleDeleteProduct = (productId: string, name: string) => {
    requestConfirmation(
      "حذف منتج من المراقبة 🗑️",
      `هل أنتِ متأكدة من حذف صنف "${name}" وإزالته نهائياً من قائمة التتبع لحارس المخزون؟`,
      async () => {
        try {
          const response = await fetch(`/api/delete-product/${productId}`, {
            method: "DELETE"
          });
          const data = await response.json();
          if (data.success) {
            showSuccess(`تم إزالة "${name}" من قائمة التتبع بنجاح.`);
          } else {
            // Fallback delete client side directly if server endpoint fails
            await deleteDoc(doc(db, "products", productId));
            showSuccess(`تم إزالة "${name}" من قائمة التتبع بنجاح.`);
          }
        } catch (err) {
          // Direct Firebase Delete as fallback
          try {
            await deleteDoc(doc(db, "products", productId));
            showSuccess(`تم إزالة "${name}" من قائمة التتبع بنجاح.`);
          } catch (fErr: any) {
            showError("فشل إزالة المنتج: " + fErr.message);
          }
        }
      },
      true,
      "نعم، احذفه",
      "إلغاء"
    );
  };

  // Delete all out of stock products (red circles)
  const handleDeleteAllOutOfStockProducts = () => {
    const outOfStockItems = products.filter(p => p.status === "out_of_stock");
    if (outOfStockItems.length === 0) {
      showError("لا يوجد أي منتجات منتهية الكمية (دائرة حمراء) لحذفها حالياً.");
      return;
    }

    requestConfirmation(
      "حذف جماعي للأصناف المنتهية 🔴🗑️",
      `هل أنتِ متأكدة من حذف كافة المنتجات منتهية الكمية (${outOfStockItems.length} منتج) نهائياً من قائمة التتبع؟`,
      async () => {
        setCheckingAll(true);
        try {
          let successCount = 0;
          for (const item of outOfStockItems) {
            try {
              const response = await fetch(`/api/delete-product/${item.id}`, {
                method: "DELETE"
              });
              const data = await response.json();
              if (data.success) {
                successCount++;
              } else {
                await deleteDoc(doc(db, "products", item.id));
                successCount++;
              }
            } catch (err) {
              // Fallback direct Firebase delete
              await deleteDoc(doc(db, "products", item.id));
              successCount++;
            }
          }
          showSuccess(`تم حذف جميع المنتجات منتهية الكمية بنجاح (${successCount} منتج) 🔴🗑️`);
        } catch (error: any) {
          showError("حدث خطأ أثناء الحذف الجماعي: " + error.message);
        } finally {
          setCheckingAll(false);
        }
      },
      true,
      "نعم، احذف الكل",
      "تراجع"
    );
  };

  // Dismiss / Mark alert as read
  const handleMarkAlertRead = async (alertId: string) => {
    try {
      const docRef = doc(db, "alerts", alertId);
      await updateDoc(docRef, { read: true });
    } catch (err) {
      console.error("Mark alert read fail:", err);
    }
  };

  // Delete alert manually
  const handleDeleteAlert = async (alertId: string) => {
    try {
      const response = await fetch(`/api/delete-alert/${alertId}`, {
        method: "DELETE"
      });
      const data = await response.json();
      if (!data.success) {
        await deleteDoc(doc(db, "alerts", alertId));
      }
    } catch (err) {
      try {
        await deleteDoc(doc(db, "alerts", alertId));
      } catch (fErr: any) {
        console.error("Alert delete error:", fErr);
      }
    }
  };

  // Clear all alerts
  const handleClearAllAlerts = () => {
    requestConfirmation(
      "تفريغ سجل الإشعارات 🔔🧹",
      "هل أنتِ متأكدة من رغبتكِ في تفريغ سجل التنبيهات بالكامل؟ لن يؤثر هذا على قائمة تتبع المنتجات.",
      async () => {
        try {
          for (const alertLog of alerts) {
            await deleteDoc(doc(db, "alerts", alertLog.id));
          }
          showSuccess("تم تفريغ سجل الإشعارات بالكامل.");
        } catch (err: any) {
          showError("حدث خطأ أثناء تفريغ الإشعارات: " + err.message);
        }
      },
      true,
      "نعم، فرغ السجل",
      "إلغاء"
    );
  };

  // Count helper functions
  const countProductsByStatus = (status: Product["status"]) => {
    return products.filter(p => p.status === status).length;
  };

  const unreadAlertsCount = alerts.filter(a => !a.read).length;

  const filteredProducts = products.filter(p => {
    // 1. Filter by status
    if (filter !== "all" && p.status !== filter) return false;
    
    // 2. Filter by search term (name, customKeywords, or sourceUrl)
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    const matchesName = p.productName?.toLowerCase().includes(term);
    const matchesKeywords = p.customKeywords?.toLowerCase().includes(term);
    const matchesUrl = p.sourceUrl?.toLowerCase().includes(term);
    return matchesName || matchesKeywords || matchesUrl;
  });

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans antialiased selection:bg-amber-500 selection:text-slate-950" dir="rtl">
      {/* Background radial glow */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-[400px] bg-amber-500/10 blur-[140px] rounded-full pointer-events-none" />

      <div className="max-w-7xl mx-auto px-4 py-8 relative">
        
        {/* Top Notification Toast */}
        <AnimatePresence>
          {errorMessage && (
            <motion.div 
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20, scale: 0.95 }}
              className="fixed top-6 left-6 right-6 md:left-auto md:w-[450px] bg-rose-950/90 border border-rose-500 text-rose-100 p-4 rounded-xl shadow-2xl backdrop-blur-md z-50 flex items-start gap-3"
            >
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="flex-1 text-sm">
                <span className="font-bold">تنبيه نظام أم روح:</span> {errorMessage}
              </div>
            </motion.div>
          )}

          {successMessage && (
            <motion.div 
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20, scale: 0.95 }}
              className="fixed top-6 left-6 right-6 md:left-auto md:w-[450px] bg-emerald-950/90 border border-emerald-500 text-emerald-100 p-4 rounded-xl shadow-2xl backdrop-blur-md z-50 flex items-start gap-3"
            >
              <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="flex-1 text-sm">
                <span className="font-bold">تم بنجاح:</span> {successMessage}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Header Branding */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-8 border-b border-slate-800">
          <div>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-600 to-amber-400 flex items-center justify-center text-slate-950 shadow-lg shadow-amber-500/20">
                <BellRing className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h1 className="text-2xl font-black tracking-tight text-white md:text-3xl">
                  متجر أم روح <span className="text-amber-400 font-medium text-lg md:text-xl">| حارس المخزون 📦🔒</span>
                </h1>
                <p className="text-slate-400 text-xs md:text-sm mt-1">
                  نظام حماية مبيعاتك وتتبع المنتجات لمنع مشاكل الطلبات الملغية تلقائياً كل 10 دقائق.
                </p>
              </div>
            </div>
          </div>

          {/* Settings & Testing */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Audio Toggle */}
            <button 
              onClick={() => setAudioEnabled(!audioEnabled)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all duration-300 ${
                audioEnabled 
                  ? "bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25" 
                  : "bg-slate-800 text-slate-500 border border-slate-700 hover:bg-slate-700"
              }`}
              title={audioEnabled ? "صوت الإنذار مفعل" : "صوت الإنذار صامت"}
            >
              <Volume2 className={`w-4 h-4 ${audioEnabled ? "text-amber-400 animate-bounce" : ""}`} />
              <span>{audioEnabled ? "صوت الإنذار: مفعل 🔊" : "صوت الإنذار: مكتوم 🔇"}</span>
            </button>

            {/* Notification Permission Request */}
            <button
              onClick={requestNotificationPermission}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all duration-300 ${
                notificationsGranted
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25"
              }`}
            >
              <Bell className="w-4 h-4" />
              <span>
                {notificationsGranted ? "إشعارات المتصفح: مصرحة" : "تفعيل إشعارات الخلفية"}
              </span>
            </button>

            {/* Test Alarm Trigger */}
            <button
              onClick={handleTestNotification}
              className="bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs px-4 py-2 rounded-xl shadow-lg shadow-amber-500/10 transition-all hover:-translate-y-0.5 flex items-center gap-2"
            >
              <Play className="w-3.5 h-3.5 fill-slate-950" />
              <span>اختبار الصوت والتنبيه</span>
            </button>
          </div>
        </header>

        {/* Info Banner */}
        <section className="mt-6 bg-slate-900/60 border border-slate-800 p-4 rounded-2xl flex items-start gap-3">
          <Info className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs md:text-sm text-slate-300 leading-relaxed">
            <strong className="text-white">كيف تعمل الأداة؟</strong> تقوم دالة الفحص في خادم غوغل كلاود بزيارة الروابط التي تدخلها كل 10 دقائق بشكل دوري صامت. إذا عاد الرابط بخطأ 404 أو وجد عبارة تدل على نفاد الكمية مثل <code className="bg-slate-800 text-amber-400 px-1.5 py-0.5 rounded text-xs font-mono">غير متوفر</code> أو <code className="bg-slate-800 text-amber-400 px-1.5 py-0.5 rounded text-xs font-mono">نفدت الكمية</code>، سيتم تلوين الدائرة باللون الأحمر فوراً ويصدح صوت إنذار قوي من جهازك لكي تقوم بإزالة المنتج من متجر أم روح للحفاظ على مصداقيتك.
          </div>
        </section>

        {/* Sleep Prevention & Background Guard Panel */}
        <section className="mt-6 bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
          <div className="bg-gradient-to-r from-amber-600/15 via-amber-500/5 to-transparent p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500/10 text-amber-400 rounded-xl shrink-0">
                <ShieldCheck className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <h2 className="text-sm font-black text-white">أداة منع النوم والحفاظ على التنبيهات بالخلفية 📱💡</h2>
                <p className="text-slate-400 text-xs mt-0.5">ضمان استمرار عمل منبه "حارس المخزون" حتى لو كان الهاتف مغلقاً أو خارج التطبيقات النشطة.</p>
              </div>
            </div>
            
            <div className="flex flex-wrap items-center gap-3">
              {/* Install PWA Button */}
              {!isAppInstalled && (
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 transition-all shadow-lg shadow-amber-500/20 animate-pulse"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تثبيت كـ تطبيق مستقل 📲</span>
                </button>
              )}

              {/* Wake Lock Toggle */}
              <button
                type="button"
                onClick={toggleWakeLock}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                  wakeLockActive
                    ? "bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20"
                    : "bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-700"
                }`}
              >
                <div className={`w-2 h-2 rounded-full ${wakeLockActive ? "bg-slate-950 animate-ping" : "bg-slate-500"}`} />
                <span>{wakeLockActive ? "منع النوم: نشط 🟢" : "تفعيل إبقاء الشاشة مضاءة 💡"}</span>
              </button>

              {/* Audio Heartbeat Keep-Alive */}
              <button
                type="button"
                onClick={toggleKeepAlive}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                  keepAliveActive
                    ? "bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20"
                    : "bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-700"
                }`}
              >
                <Activity className={`w-3.5 h-3.5 ${keepAliveActive ? "animate-spin" : ""}`} />
                <span>{keepAliveActive ? "معزز الصوت بالخلفية: نشط 🎵" : "تفعيل النبض الصامت بالخلفية 🔊"}</span>
              </button>
            </div>
          </div>
          
          <div className="p-5 grid grid-cols-1 md:grid-cols-3 gap-6 bg-slate-900/30">
            {/* Guide Item 1 */}
            <div className="flex gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-800 flex items-center justify-center text-amber-400 font-bold text-xs shrink-0 mt-0.5">
                ١
              </div>
              <div>
                <h3 className="text-xs font-bold text-white mb-1 flex items-center gap-1.5">
                  تثبيت كـ تطبيق هاتف (PWA)
                  <span className="text-[10px] bg-slate-800 text-amber-400 px-1.5 py-0.5 rounded-full font-medium">هام جداً</span>
                </h3>
                <p className="text-slate-400 text-xs leading-relaxed mb-2">
                  اضغط على زر خيارات المتصفح (النقاط الثلاث) ثم اختر <strong className="text-slate-200">"إضافة للشاشة الرئيسية"</strong> أو <strong className="text-slate-200">"تثبيت التطبيق"</strong>. تثبيت التطبيق يمنع النظام من إغلاقه بالخلفية تماماً.
                </p>
                {!isAppInstalled && (
                  <button
                    type="button"
                    onClick={handleInstallClick}
                    className="mt-2 inline-flex items-center gap-2 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-bold transition-all shadow-md"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>اضغطي للتثبيت الفوري هنا 📲</span>
                  </button>
                )}
              </div>
            </div>

            {/* Guide Item 2 */}
            <div className="flex gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-800 flex items-center justify-center text-amber-400 font-bold text-xs shrink-0 mt-0.5">
                ٢
              </div>
              <div>
                <h3 className="text-xs font-bold text-white mb-1 flex items-center gap-1.5">
                  إبقاء الشاشة نشطة (منع النوم)
                </h3>
                <p className="text-slate-400 text-xs leading-relaxed">
                  شغّل زر <strong className="text-slate-200">"إبقاء الشاشة مضاءة"</strong> أعلاه وضع هاتفك على الشاحن الجانبي. تمنع هذه الميزة الهاتف من الخمول، فيستمر الفحص الفوري والصوت بالصدوح فوراً في نفس اللحظة.
                </p>
              </div>
            </div>

            {/* Guide Item 3 */}
            <div className="flex gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-800 flex items-center justify-center text-amber-400 font-bold text-xs shrink-0 mt-0.5">
                ٣
              </div>
              <div>
                <h3 className="text-xs font-bold text-white mb-1 flex items-center gap-1.5">
                  إلغاء تحسين بطارية التطبيق
                </h3>
                <p className="text-slate-400 text-xs leading-relaxed">
                  من إعدادات الهاتف &larr; <strong className="text-slate-200">"التطبيقات"</strong> &larr; اختر تطبيق حارس المخزون أو متصفحك &larr; <strong className="text-slate-200">"البطارية"</strong> ثم حددها <strong className="text-amber-400">"غير مقيدة" (Unrestricted)</strong> لضمان بقائه يعمل دون قيود.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Bento Grid Analytics Cards */}
        <section className="grid grid-cols-2 md:grid-cols-5 gap-4 mt-6">
          <div className="bg-slate-900/40 border border-slate-800/80 p-4 rounded-2xl">
            <span className="text-slate-400 text-xs">إجمالي المنتجات</span>
            <div className="text-2xl font-black text-white mt-1">{products.length}</div>
          </div>
          
          <div className="bg-slate-900/40 border border-slate-800/80 p-4 rounded-2xl flex items-center justify-between">
            <div>
              <span className="text-slate-400 text-xs">منتجات متوفرة</span>
              <div className="text-2xl font-black text-emerald-400 mt-1">{countProductsByStatus("available")}</div>
            </div>
            <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
          </div>

          <div 
            onClick={() => setIsUnavailablePageOpen(true)}
            className="bg-slate-900/40 border border-slate-800/80 p-4 rounded-2xl flex items-center justify-between cursor-pointer hover:bg-rose-950/20 hover:border-rose-500/30 transition-all duration-300 group"
            title="اضغط لفتح صفحة مستقلة بكافة التفاصيل والروابط للأصناف غير المتوفرة"
          >
            <div>
              <span className="text-slate-400 text-xs group-hover:text-rose-300 transition-colors flex items-center gap-1">
                <span>نفدت / محذوفة</span>
                <span className="text-[9px] bg-rose-500/15 text-rose-300 px-1.5 py-0.5 rounded font-bold animate-pulse">عرض التفاصيل 📲</span>
              </span>
              <div className="text-2xl font-black text-rose-400 mt-1">{countProductsByStatus("out_of_stock")}</div>
            </div>
            <div className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-md shadow-rose-500/30 animate-pulse" />
          </div>

          <div className="bg-slate-900/40 border border-slate-800/80 p-4 rounded-2xl flex items-center justify-between">
            <div>
              <span className="text-slate-400 text-xs">أخطاء بالرابط</span>
              <div className="text-2xl font-black text-amber-400 mt-1">{countProductsByStatus("error")}</div>
            </div>
            <div className="w-2.5 h-2.5 rounded-full bg-amber-500" />
          </div>

          <div className="bg-slate-900/40 border border-slate-800/80 p-4 rounded-2xl col-span-2 md:col-span-1 flex items-center justify-between">
            <div>
              <span className="text-slate-400 text-xs">تنبيهات غير مقروءة</span>
              <div className="text-2xl font-black text-white mt-1">
                {unreadAlertsCount > 0 ? (
                  <span className="text-rose-400 animate-pulse font-black">{unreadAlertsCount}</span>
                ) : (
                  "0"
                )}
              </div>
            </div>
            {unreadAlertsCount > 0 && (
              <span className="flex h-3 w-3 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-500"></span>
              </span>
            )}
          </div>
        </section>

        {/* Main Content Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mt-8 items-start">
          
          {/* Right Column: Forms & Controls */}
          <div className="lg:col-span-1 space-y-6">
            
            {/* Add product card */}
            <div className="bg-slate-900/80 border border-slate-800 p-6 rounded-3xl shadow-xl">
              <h2 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                <Plus className="w-5 h-5 text-amber-400" />
                <span>إضافة منتج جديد للمراقبة</span>
              </h2>

              <form onSubmit={handleAddProduct} className="space-y-4">
                <div>
                  <label className="block text-slate-300 text-xs mb-1.5 font-medium">اسم الصنف في متجرك:</label>
                  <input 
                    type="text" 
                    placeholder="مثال: فستان سهرة مخملي" 
                    value={productName}
                    onChange={(e) => setProductName(e.target.value)}
                    className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 text-xs mb-1.5 font-medium">رابط المنتج الأصلي (الموقع المصدري):</label>
                  <input 
                    type="url" 
                    placeholder="https://example.com/product/..." 
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-slate-300 text-xs font-medium">كلمات دلالية إضافية مخصصة للنفاد (اختياري):</label>
                    <span className="text-[10px] text-slate-500">مفصولة بفاصلة</span>
                  </div>
                  <input 
                    type="text" 
                    placeholder="مثال: غير متوفر، مباع بالكامل، out of stock" 
                    value={customKeywords}
                    onChange={(e) => setCustomKeywords(e.target.value)}
                    className="w-full bg-slate-950/70 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm py-3 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {submitting ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  <span>حفظ المنتج والبدء بالمراقبة</span>
                </button>
              </form>
            </div>

            {/* Alert Logs */}
            <div className="bg-slate-900/80 border border-slate-800 p-6 rounded-3xl shadow-xl">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Bell className="w-5 h-5 text-rose-400" />
                  <span>سجل الإشعارات الأخير</span>
                </h2>
                {alerts.length > 0 && (
                  <button 
                    onClick={handleClearAllAlerts}
                    className="text-slate-500 hover:text-slate-300 text-[10px] transition-colors"
                  >
                    تفريغ الكل
                  </button>
                )}
              </div>

              <div className="space-y-3 max-h-[350px] overflow-y-auto pr-1">
                {alerts.length === 0 ? (
                  <div className="text-center py-8 text-slate-500 text-xs">
                    <CheckCircle className="w-8 h-8 text-slate-600 mx-auto mb-2 opacity-50" />
                    لا يوجد أي تنبيهات حالياً. متجرك في أمان كامل!
                  </div>
                ) : (
                  alerts.map((alertItem, idx) => (
                    <div 
                      key={`${alertItem.id}-${idx}`}
                      className={`p-3 rounded-xl border text-xs leading-relaxed transition-all relative group ${
                        alertItem.read 
                          ? "bg-slate-950/40 border-slate-900/80 text-slate-400" 
                          : "bg-rose-950/20 border-rose-900/40 text-slate-200 shadow-sm"
                      }`}
                    >
                      <button 
                        onClick={() => handleDeleteAlert(alertItem.id)}
                        className="absolute left-2.5 top-2.5 text-slate-600 hover:text-rose-400 transition-colors opacity-0 group-hover:opacity-100"
                        title="حذف هذا الإشعار من السجل"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>

                      <div className="flex items-center gap-1.5 font-bold mb-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                        <span className="text-white">{alertItem.productName}</span>
                      </div>
                      <p className="text-slate-300 text-[11px] mb-2">{alertItem.message}</p>
                      
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span>{new Date(alertItem.timestamp).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                        {!alertItem.read && (
                          <button 
                            onClick={() => handleMarkAlertRead(alertItem.id)}
                            className="text-amber-400 hover:text-amber-300 underline underline-offset-2"
                          >
                            تحديد كمقروء
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

          </div>

          {/* Left Column: Monitored URLs list */}
          <div className="lg:col-span-2 space-y-4">
            
            {/* Search Box Card */}
            <div className="bg-slate-900/80 border border-slate-800 p-4 rounded-3xl shadow-xl flex items-center gap-3">
              <div className="relative flex-1">
                <input
                  type="text"
                  placeholder="البحث الفعلي المباشر... ابحث باسم الصنف، الرابط المصدري، أو الكلمات الدلالية"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full bg-slate-950/70 border border-slate-800 rounded-xl pr-10 pl-10 py-3 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors font-sans"
                />
                <Search className="absolute right-3.5 top-3.5 w-4 h-4 text-slate-500" />
                {searchTerm && (
                  <button 
                    onClick={() => setSearchTerm("")}
                    className="absolute left-3.5 top-3.5 text-slate-500 hover:text-white transition-colors"
                    title="مسح البحث"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Filter buttons & global controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/80 border border-slate-800 p-4 rounded-2xl shadow-md">
              <div className="flex flex-wrap items-center gap-2">
                <button 
                  onClick={() => setFilter("all")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${filter === "all" ? "bg-slate-800 text-white border border-slate-700" : "text-slate-400 hover:text-slate-200"}`}
                >
                  الكل ({products.length})
                </button>
                <button 
                  onClick={() => setFilter("available")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${filter === "available" ? "bg-emerald-950/40 text-emerald-300 border border-emerald-800/50" : "text-slate-400 hover:text-slate-200"}`}
                >
                  🟢 متوفر ({countProductsByStatus("available")})
                </button>
                <button 
                  onClick={() => setFilter("out_of_stock")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${filter === "out_of_stock" ? "bg-rose-950/40 text-rose-300 border border-rose-800/50" : "text-slate-400 hover:text-slate-200"}`}
                >
                  🔴 نفد / محذوف ({countProductsByStatus("out_of_stock")})
                </button>
                <button 
                  onClick={() => setFilter("error")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${filter === "error" ? "bg-amber-950/40 text-amber-300 border border-amber-800/50" : "text-slate-400 hover:text-slate-200"}`}
                >
                  ⚠️ خطأ بالاتصال ({countProductsByStatus("error")})
                </button>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Delete All Out of Stock Button */}
                {countProductsByStatus("out_of_stock") > 0 && (
                  <button
                    onClick={handleDeleteAllOutOfStockProducts}
                    disabled={checkingAll}
                    className="bg-rose-950/45 hover:bg-rose-900/60 text-rose-300 border border-rose-800/40 text-xs px-4 py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                    <span>حذف الأصناف الحمراء نهائياً ({countProductsByStatus("out_of_stock")})</span>
                  </button>
                )}

                {/* Force refresh button */}
                <button
                  onClick={checkAllMonitoredProducts}
                  disabled={checkingAll}
                  className="bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 text-xs px-4 py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingAll ? "animate-spin text-amber-400" : ""}`} />
                  <span>{checkingAll ? "جاري الفحص الشامل..." : "فحص وتحديث كل الأصناف الآن"}</span>
                </button>
              </div>
            </div>

            {/* Products List Table */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-3xl overflow-hidden shadow-xl">
              
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 text-xs bg-slate-900/40">
                      <th className="p-4 font-bold">اسم الصنف في أم روح</th>
                      <th className="p-4 font-bold">حالة التواجد</th>
                      <th className="p-4 font-bold">رابط الفحص الدوري</th>
                      <th className="p-4 font-bold text-center">الإجراءات والتحكم</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-900">
                    {filteredProducts.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="p-12 text-center text-slate-500 text-sm">
                          <AlertTriangle className="w-12 h-12 text-slate-700 mx-auto mb-3 opacity-60" />
                          <span>لا يوجد منتجات في هذه الفئة حالياً. أضف منتجات للبدء بحمايتها!</span>
                        </td>
                      </tr>
                    ) : (
                      filteredProducts.map((product, idx) => {
                        const isCurrentlyChecking = checkingItemId === product.id || product.status === "checking";
                        
                        return (
                          <tr key={`${product.id}-${idx}`} className="hover:bg-slate-900/30 transition-colors text-xs md:text-sm">
                            {/* Product Name */}
                            <td className="p-4 font-semibold text-white">
                              <div>
                                {product.productName}
                                {product.customKeywords && (
                                  <div className="text-[10px] text-slate-500 font-normal mt-0.5">
                                    تنبيه مخصص: {product.customKeywords}
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* Status Indicator */}
                            <td className="p-4">
                              <div className="flex items-center gap-2">
                                {isCurrentlyChecking ? (
                                  <>
                                    <span className="flex h-2.5 w-2.5 relative">
                                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-400"></span>
                                    </span>
                                    <span className="text-amber-400 font-medium text-xs animate-pulse">جاري الفحص...</span>
                                  </>
                                ) : product.status === "available" ? (
                                  <>
                                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-md shadow-emerald-500/30" />
                                    <span className="text-emerald-400 font-medium text-xs">🟢 متوفر ونشط</span>
                                  </>
                                ) : product.status === "out_of_stock" ? (
                                  <>
                                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-md shadow-rose-500/30 animate-pulse" />
                                    <span className="text-rose-400 font-bold text-xs">🔴 محذوف / غير متوفر</span>
                                  </>
                                ) : (
                                  <>
                                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shadow-md shadow-amber-500/30" />
                                    <span className="text-amber-400 font-medium text-xs" title="انتهت مهلة الطلب أو حظر الموقع المحاولة">⚠️ خطأ بالرابط</span>
                                  </>
                                )}
                              </div>
                            </td>

                            {/* Link Badge */}
                            <td className="p-4">
                              <a 
                                href={product.sourceUrl} 
                                target="_blank" 
                                rel="noopener noreferrer" 
                                className="inline-flex items-center gap-1 bg-slate-950 border border-slate-800 text-slate-400 hover:text-amber-400 hover:border-amber-500/30 px-2.5 py-1 rounded-lg text-xs transition-colors max-w-[200px] truncate"
                              >
                                <span className="truncate">{new URL(product.sourceUrl).hostname}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            </td>

                            {/* Actions */}
                            <td className="p-4 text-center">
                              <div className="flex items-center justify-center gap-2">
                                <button
                                  onClick={() => checkSingleProduct(product.id)}
                                  disabled={isCurrentlyChecking || checkingAll}
                                  className="p-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-white transition-all border border-slate-800 disabled:opacity-40"
                                  title="افحص هذا الصنف فوراً"
                                >
                                  <RefreshCw className={`w-3.5 h-3.5 ${isCurrentlyChecking ? "animate-spin text-amber-400" : ""}`} />
                                </button>
                                <button
                                  onClick={() => handleDeleteProduct(product.id, product.productName)}
                                  disabled={isCurrentlyChecking || checkingAll}
                                  className="p-1.5 rounded-lg bg-rose-950/20 hover:bg-rose-950 text-rose-400 hover:text-white transition-all border border-rose-950/40 disabled:opacity-40"
                                  title="حذف هذا الصنف نهائياً"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Table Footer Stats */}
              <div className="bg-slate-900/40 border-t border-slate-800 p-4 text-xs text-slate-500 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="flex items-center gap-1">
                  <Info className="w-3.5 h-3.5" />
                  <span>جميع البيانات يتم حفظها سحابياً في غوغل كلاود فايربيس بشكل فوري ومستمر.</span>
                </span>
                
                {products.length > 0 && (
                  <span>
                    آخر تحديث تلقائي تم رصده:{" "}
                    <strong className="text-slate-300">
                      {products[0].lastChecked 
                        ? new Date(products[0].lastChecked).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })
                        : "لم يتم بعد"}
                    </strong>
                  </span>
                )}
              </div>

            </div>

          </div>

        </div>

      </div>

      {/* Full screen immersive page/view for unavailable products */}
      <AnimatePresence>
        {isUnavailablePageOpen && (
          <motion.div
            initial={{ opacity: 0, x: typeof window !== "undefined" && window.innerWidth > 768 ? 200 : 0, y: typeof window !== "undefined" && window.innerWidth <= 768 ? 100 : 0 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, x: typeof window !== "undefined" && window.innerWidth > 768 ? 200 : 0, y: typeof window !== "undefined" && window.innerWidth <= 768 ? 100 : 0 }}
            transition={{ type: "spring", damping: 25, stiffness: 200 }}
            className="fixed inset-0 z-50 bg-slate-950 text-slate-100 overflow-y-auto"
            dir="rtl"
          >
            {/* Top ambient glow */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-[300px] bg-rose-500/10 blur-[120px] rounded-full pointer-events-none" />

            <div className="max-w-6xl mx-auto px-4 py-8 relative">
              
              {/* Navigation back and header */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-6 border-b border-slate-800">
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    onClick={() => setIsUnavailablePageOpen(false)}
                    className="p-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white transition-all border border-slate-850 flex items-center justify-center gap-2"
                    title="العودة للرئيسية"
                  >
                    <ArrowRight className="w-5 h-5 text-amber-400" />
                    <span className="text-xs font-bold pl-1 font-sans">العودة للوحة التحكم</span>
                  </button>
                  <div>
                    <h1 className="text-xl md:text-2xl font-black text-rose-400 flex items-center gap-2">
                      <span>الأصناف غير المتوفرة حالياً 🔴</span>
                      <span className="text-xs font-semibold bg-rose-500/10 text-rose-300 border border-rose-500/20 px-2.5 py-1 rounded-full">
                        {products.filter(p => p.status === "out_of_stock").length} منتج
                      </span>
                    </h1>
                    <p className="text-slate-400 text-xs md:text-sm mt-1">
                      تفاصيل وروابط المنتجات التي تم رصد نفادها أو حذفها من المتجر الأصلي. يمكنك إدارتها وحذفها من هنا مباشرة.
                    </p>
                  </div>
                </div>

                {/* Bulk Actions */}
                <div className="flex items-center gap-3 shrink-0">
                  {products.filter(p => p.status === "out_of_stock").length > 0 && (
                    <button
                      onClick={handleDeleteAllOutOfStockProducts}
                      className="bg-rose-950/45 hover:bg-rose-900/60 text-rose-300 border border-rose-800/40 font-bold text-xs px-4 py-2.5 rounded-xl shadow-lg shadow-rose-900/20 transition-all flex items-center gap-2"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                      <span className="font-sans">حذف كافة الأصناف غير المتوفرة ({products.filter(p => p.status === "out_of_stock").length})</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Unavailables List */}
              <div className="mt-8">
                {products.filter(p => p.status === "out_of_stock").length === 0 ? (
                  <div className="text-center py-20 bg-slate-900/40 border border-slate-800/80 rounded-3xl p-8 max-w-lg mx-auto">
                    <CheckCircle className="w-16 h-16 text-emerald-500 mx-auto mb-4 animate-bounce" />
                    <h2 className="text-lg font-bold text-white mb-2">ممتاز! لا توجد منتجات منتهية الكمية</h2>
                    <p className="text-slate-400 text-sm leading-relaxed">
                      كل المنتجات التي تراقبها متوفرة ونشطة في المواقع المصدرية حالياً. متجر أم روح خالي من المشاكل!
                    </p>
                    <button
                      onClick={() => setIsUnavailablePageOpen(false)}
                      className="mt-6 px-5 py-2.5 bg-slate-900 hover:bg-slate-850 border border-slate-800 text-white text-xs font-semibold rounded-xl transition-all font-sans"
                    >
                      الرجاء العودة للوحة الرئيسية
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {products.filter(p => p.status === "out_of_stock").map((product, index) => {
                      const isCurrentlyChecking = checkingItemId === product.id;
                      
                      return (
                        <motion.div
                          initial={{ opacity: 0, y: 15 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: index * 0.05 }}
                          key={`unavail-${product.id}`}
                          className="bg-slate-900/60 border border-slate-800 p-5 rounded-2xl flex flex-col justify-between gap-4 transition-all hover:border-rose-500/30 relative"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-4">
                              <div className="space-y-1">
                                <h3 className="font-bold text-white text-sm md:text-base">{product.productName}</h3>
                                {product.customKeywords && (
                                  <span className="inline-block text-[10px] bg-slate-950 text-amber-400 border border-slate-800 px-2 py-0.5 rounded-md font-medium">
                                    تنبيه مخصص: {product.customKeywords}
                                  </span>
                                )}
                              </div>
                              <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-500/10 text-rose-400 border border-rose-500/20 shrink-0">
                                غير متوفر 🔴
                              </span>
                            </div>

                            <div className="mt-4 text-xs text-slate-400 space-y-2">
                              <div className="flex items-center gap-1.5">
                                <span className="text-slate-500 shrink-0">الموقع المصدري:</span>
                                <a
                                  href={product.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-amber-400 hover:underline inline-flex items-center gap-1 truncate max-w-[280px] font-sans"
                                >
                                  <span className="truncate">{product.sourceUrl}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </div>
                              {product.lastChecked && (
                                <div>
                                  <span className="text-slate-500">آخر فحص تلقائي:</span>{" "}
                                  <span className="text-slate-300">
                                    {new Date(product.lastChecked).toLocaleString("ar-EG")}
                                  </span>
                                </div>
                              )}
                              {product.createdAt && (
                                <div>
                                  <span className="text-slate-500">تاريخ الإضافة:</span>{" "}
                                  <span className="text-slate-300">
                                    {new Date(product.createdAt).toLocaleDateString("ar-EG")}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Action Buttons */}
                          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800/60 mt-2">
                            <button
                              onClick={() => checkSingleProduct(product.id)}
                              disabled={isCurrentlyChecking}
                              className="px-3 py-2 rounded-lg bg-slate-950 hover:bg-slate-800 text-xs text-slate-300 hover:text-white transition-all border border-slate-800 flex items-center gap-1.5 disabled:opacity-45 font-sans"
                              title="إعادة الفحص الآن"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${isCurrentlyChecking ? "animate-spin text-amber-400" : ""}`} />
                              <span>تحديث الحالة</span>
                            </button>
                            <button
                              onClick={() => {
                                handleDeleteProduct(product.id, product.productName);
                              }}
                              className="px-3 py-2 rounded-lg bg-rose-950/20 hover:bg-rose-950 text-xs text-rose-400 hover:text-white transition-all border border-rose-950/40 flex items-center gap-1.5 font-sans"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                              <span>حذف من المراقبة</span>
                            </button>
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Custom Confirmation Modal */}
      <AnimatePresence>
        {confirmModal.isOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
              className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm"
            />

            {/* Modal Body */}
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
              className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl text-right overflow-hidden"
              dir="rtl"
            >
              {/* Header Icon Indicator */}
              <div className="flex items-center gap-3 mb-4 border-b border-slate-800/60 pb-3">
                <div className={`p-2 rounded-lg ${confirmModal.isDanger ? "bg-rose-500/10 text-rose-400" : "bg-amber-500/10 text-amber-400"}`}>
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-slate-100">
                  {confirmModal.title}
                </h3>
              </div>

              {/* Message */}
              <p className="text-slate-300 text-sm leading-relaxed mb-6">
                {confirmModal.message}
              </p>

              {/* Actions Footer */}
              <div className="flex items-center justify-end gap-3 border-t border-slate-800/60 pt-4">
                <button
                  type="button"
                  onClick={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
                  className="px-4 py-2 text-xs font-medium text-slate-400 bg-slate-800 hover:bg-slate-750 border border-slate-700/60 rounded-xl transition-all"
                >
                  {confirmModal.cancelText || "تراجع"}
                </button>
                <button
                  type="button"
                  onClick={confirmModal.onConfirm}
                  className={`px-4 py-2 text-xs font-bold text-white rounded-xl transition-all shadow-md ${
                    confirmModal.isDanger 
                      ? "bg-rose-600 hover:bg-rose-500 shadow-rose-900/20" 
                      : "bg-amber-600 hover:bg-amber-500 shadow-amber-900/20"
                  }`}
                >
                  {confirmModal.confirmText || "تأكيد"}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
}
