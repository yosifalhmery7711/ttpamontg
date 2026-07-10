import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { initializeApp } from "firebase/app";
import { 
  getFirestore, 
  collection, 
  getDocs, 
  doc, 
  updateDoc, 
  addDoc, 
  getDoc,
  deleteDoc
} from "firebase/firestore";

// Initialize Firebase SDK server-side
const configPath = path.join(process.cwd(), "firebase-applet-config.json");
let firebaseConfig: any;

if (fs.existsSync(configPath)) {
  firebaseConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
} else {
  // Fallback to environment variables for external deployment (e.g. Render/Vercel)
  firebaseConfig = {
    apiKey: process.env.FIREBASE_API_KEY,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.FIREBASE_APP_ID,
    firestoreDatabaseId: process.env.FIREBASE_FIRESTORE_DATABASE_ID || "(default)"
  };
}

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  console.error("CRITICAL ERROR: Firebase configuration is missing! Please provide firebase-applet-config.json or define FIREBASE_* environment variables.");
  process.exit(1);
}

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId || "(default)");

const app = express();
app.use(express.json());
const PORT = 3000;

// Helper to fetch with an execution timeout and safe manual HTTP redirect-following
async function fetchWithTimeout(resource: string, options: any = {}) {
  const { timeout = 6000 } = options; // 6 seconds timeout
  let currentUrl = resource;
  let redirects = 0;
  const maxRedirects = 10;

  // Clean the URL initially if needed
  const initialExtracted = currentUrl.match(/https?:\/\/[^\s]+/i);
  if (initialExtracted) {
    currentUrl = initialExtracted[0];
  }

  while (redirects < maxRedirects) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(currentUrl, {
        ...options,
        redirect: "manual", // Prevent native fetch from crashing on non-HTTP schemas like shein://
        signal: controller.signal
      });
      clearTimeout(id);

      // Handle redirect manually
      if (response.status >= 300 && response.status <= 308) {
        const location = response.headers.get("location");
        if (!location) {
          return response;
        }

        // Resolve absolute or relative URL
        const resolvedUrl = new URL(location, currentUrl).toString();

        // Check if redirect target is a custom/deep-link protocol
        if (!resolvedUrl.startsWith("http://") && !resolvedUrl.startsWith("https://")) {
          console.log(`[Redirect Safety] Stopped redirect at non-HTTP scheme: ${resolvedUrl}`);
          // Return a mock successful Response so it doesn't crash or get marked as out_of_stock
          return new Response("<html><body>Active Deep Link Redirect</body></html>", {
            status: 200,
            statusText: "OK",
            headers: { "Content-Type": "text/html" }
          });
        }

        currentUrl = resolvedUrl;
        redirects++;
        continue;
      }

      return response;
    } catch (error) {
      clearTimeout(id);
      throw error;
    }
  }

  throw new Error("Too many redirects");
}

// Scraper function to check a single product
async function checkProductAvailability(product: any): Promise<{ status: "available" | "out_of_stock" | "error"; message: string }> {
  let url = product.sourceUrl;
  if (!url) {
    return { status: "error", message: "الرابط فارغ أو غير متاح" };
  }

  // Clean the URL: extract actual http/https URL if embedded or prefixed (e.g., EasyFavehttps://...)
  const extracted = url.match(/https?:\/\/[^\s]+/i);
  if (extracted) {
    url = extracted[0];
  } else if (url && !url.match(/^[a-zA-Z]+:\/\//)) {
    url = "https://" + url;
  }

  try {
    new URL(url);
  } catch (e) {
    return { status: "error", message: `تنسيق رابط المنتج غير صحيح: ${url}` };
  }

  try {
    // Send browser-like headers to avoid bot detection
    const response = await fetchWithTimeout(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
        "Cache-Control": "no-cache",
        "Pragma": "no-cache"
      }
    });

    if (response.status === 404 || response.status === 410) {
      return { 
        status: "out_of_stock", 
        message: "تم حذف الصفحة أو المنتج غير موجود نهائياً (رمز الخطأ 404/410)" 
      };
    }

    if (!response.ok) {
      return { 
        status: "error", 
        message: `فشل الوصول للموقع الأصلي: رمز الاستجابة ${response.status}` 
      };
    }

    const html = await response.text();
    const lowerHtml = html.toLowerCase();

    // Default indicators for out-of-stock items in Arabic and English
    const defaultKeywords = [
      "غير متوفر",
      "نفدت الكمية",
      "نفذت الكمية",
      "انتهت الكمية",
      "غير متاح",
      "انتهى من المخزن",
      "خارج المخزن",
      "غير متوفر حاليا",
      "غير متوفر حالياً",
      "sold out",
      "out of stock",
      "not available",
      "product deleted",
      "هذا المنتج غير موجود",
      "الصفحة غير موجودة",
      "404 -",
      "لا يمكن العثور",
      "عذراً، هذا المنتج غير متوفر"
    ];

    // Read custom keywords if defined
    let keywordsToCheck = [...defaultKeywords];
    if (product.customKeywords) {
      const custom = product.customKeywords
        .split(",")
        .map((k: string) => k.trim().toLowerCase())
        .filter((k: string) => k.length > 0);
      keywordsToCheck = [...keywordsToCheck, ...custom];
    }

    // Scan for any matches
    for (const keyword of keywordsToCheck) {
      if (lowerHtml.includes(keyword)) {
        return { 
          status: "out_of_stock", 
          message: `تم العثور على مؤشر نفاد الكمية: "${keyword}"` 
        };
      }
    }

    return { status: "available", message: "المنتج متوفر ونشط على الموقع الأصلي" };
  } catch (error: any) {
    console.error(`Error crawling ${url}:`, error.message || error);
    return { 
      status: "error", 
      message: `فشل الاتصال بالموقع الأصلي أو انتهت مهلة الطلب: ${error.message || error}` 
    };
  }
}

// Function to perform global check of all products in Firestore
async function checkAllProducts(): Promise<{ total: number; available: number; outOfStock: number; error: number }> {
  console.log(`[Background Job] Starting automatic checks for products...`);
  let availableCount = 0;
  let outOfStockCount = 0;
  let errorCount = 0;

  try {
    const productsRef = collection(db, "products");
    const snapshot = await getDocs(productsRef);
    const productsList: any[] = [];
    
    snapshot.forEach(docSnap => {
      productsList.push({ id: docSnap.id, ...docSnap.data() });
    });

    console.log(`[Background Job] Found ${productsList.length} products to check.`);

    // Set all products to 'checking' status concurrently
    await Promise.all(productsList.map(async (product) => {
      const docRef = doc(db, "products", product.id);
      await updateDoc(docRef, { status: "checking" });
    }));

    // Run scraping and updating in parallel
    const checkPromises = productsList.map(async (product) => {
      console.log(`[Background Job] Checking product: ${product.productName} (${product.id})`);
      const checkResult = await checkProductAvailability(product);
      
      // If the product went from available to out_of_stock, create an alert
      if (checkResult.status === "out_of_stock" && product.status !== "out_of_stock") {
        console.log(`[ALERT] Product ${product.productName} went out of stock! Creating alert.`);
        const alertsRef = collection(db, "alerts");
        await addDoc(alertsRef, {
          productId: product.id,
          productName: product.productName,
          sourceUrl: product.sourceUrl,
          type: "out_of_stock",
          message: `تم رصد حذف المنتج أو نفاد كميته: ${checkResult.message}`,
          timestamp: new Date().toISOString(),
          read: false
        });
      }

      // Update in Firestore
      const docRef = doc(db, "products", product.id);
      await updateDoc(docRef, {
        status: checkResult.status,
        lastChecked: new Date().toISOString()
      });

      return checkResult.status;
    });

    const results = await Promise.all(checkPromises);

    for (const status of results) {
      if (status === "available") availableCount++;
      else if (status === "out_of_stock") outOfStockCount++;
      else errorCount++;
    }

    console.log(`[Background Job] Complete. Available: ${availableCount}, Out of Stock: ${outOfStockCount}, Failures: ${errorCount}`);
    return {
      total: productsList.length,
      available: availableCount,
      outOfStock: outOfStockCount,
      error: errorCount
    };
  } catch (error) {
    console.error(`[Background Job] Error in checkAllProducts:`, error);
    return { total: 0, available: 0, outOfStock: 0, error: 0 };
  }
}

// Helper to check if current time is within active operating hours (based on Asia/Riyadh timezone)
function isWithinOperatingHours(): boolean {
  try {
    // Get current hour in Asia/Riyadh timezone (UTC+3)
    const riyadhTimeStr = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Riyadh",
      hour: "numeric",
      hour12: false
    }).format(new Date());
    
    const currentHour = parseInt(riyadhTimeStr, 10);
    
    // Default active hours: 08:00 to 23:00 (Riyadh local time)
    const startHour = process.env.ACTIVE_HOUR_START ? parseInt(process.env.ACTIVE_HOUR_START, 10) : 8;
    const endHour = process.env.ACTIVE_HOUR_END ? parseInt(process.env.ACTIVE_HOUR_END, 10) : 23;
    
    if (startHour <= endHour) {
      return currentHour >= startHour && currentHour <= endHour;
    } else {
      // Handles overnight ranges
      return currentHour >= startHour || currentHour <= endHour;
    }
  } catch (error) {
    console.error("[Operating Hours] Error calculating hours, defaulting to true:", error);
    return true;
  }
}

// Run the checks at a configurable interval (defaults to 30 minutes to save resources and avoid API rate limits)
const CHECK_INTERVAL_MINUTES = process.env.CHECK_INTERVAL_MINUTES 
  ? parseInt(process.env.CHECK_INTERVAL_MINUTES, 10) 
  : 30;
const CHECK_INTERVAL = CHECK_INTERVAL_MINUTES * 60 * 1000;

console.log(`[Background Job Setup] Interval set to ${CHECK_INTERVAL_MINUTES} minutes. Active hours (Asia/Riyadh): ${process.env.ACTIVE_HOUR_START || "8"} to ${process.env.ACTIVE_HOUR_END || "23"}`);

setInterval(() => {
  if (!isWithinOperatingHours()) {
    console.log(`[Background Job] Current time is outside active operating hours. Skipping product verification to conserve resources.`);
    return;
  }
  checkAllProducts().catch(err => {
    console.error("[Background Job Interval Error]:", err);
  });
}, CHECK_INTERVAL);

// API Routes

// Trigger manually checking all products
app.post("/api/check-all", async (req, res) => {
  try {
    const results = await checkAllProducts();
    res.json({ success: true, results });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Trigger checking a single product manually
app.post("/api/check-item/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const docRef = doc(db, "products", id);
    const docSnap = await getDoc(docRef);
    if (!docSnap.exists()) {
      return res.status(404).json({ success: false, error: "المنتج غير موجود" });
    }

    const product: any = { id: docSnap.id, ...docSnap.data() };
    
    // Set checking status
    await updateDoc(docRef, { status: "checking" });

    const checkResult = await checkProductAvailability(product);

    // If product became out_of_stock, create an alert
    if (checkResult.status === "out_of_stock" && product.status !== "out_of_stock") {
      const alertsRef = collection(db, "alerts");
      await addDoc(alertsRef, {
        productId: product.id,
        productName: product.productName,
        sourceUrl: product.sourceUrl,
        type: "out_of_stock",
        message: `تم رصد حذف المنتج أو نفاد كميته: ${checkResult.message}`,
        timestamp: new Date().toISOString(),
        read: false
      });
    }

    // Update product document
    await updateDoc(docRef, {
      status: checkResult.status,
      lastChecked: new Date().toISOString()
    });

    res.json({ success: true, status: checkResult.status, message: checkResult.message });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Trigger a dummy test alert to let the user test sound/notifications
app.post("/api/trigger-test-alert", async (req, res) => {
  try {
    const alertsRef = collection(db, "alerts");
    const docRef = await addDoc(alertsRef, {
      productId: "test-id",
      productName: "منتج تجريبي متجر أم روح",
      sourceUrl: "https://example.com/test-product",
      type: "out_of_stock",
      message: "هذا تنبيه تجريبي لاختبار الصوت القوي والإشعارات بنجاح!",
      timestamp: new Date().toISOString(),
      read: false
    });
    res.json({ success: true, id: docRef.id });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Delete an alert manually
app.delete("/api/delete-alert/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const docRef = doc(db, "alerts", id);
    await deleteDoc(docRef);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Delete a product manually (with its alerts if any)
app.delete("/api/delete-product/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const docRef = doc(db, "products", id);
    await deleteDoc(docRef);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Integrate Vite Middleware for Hot Module Replacement in dev, static files in production
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Um Rouh Stock Guard] Server running on http://localhost:${PORT}`);
    // Trigger initial check-all on startup asynchronously so we get instant state on boot
    console.log(`[Um Rouh Stock Guard] Scheduling initial startup product verification...`);
    setTimeout(() => {
      if (isWithinOperatingHours()) {
        checkAllProducts().catch(err => console.error("Initial checkAllProducts error:", err));
      } else {
        console.log(`[Um Rouh Stock Guard] Outside operating hours. Skipping initial startup product verification to conserve free tier quota.`);
      }
    }, 5000);
  });
}

startServer();
