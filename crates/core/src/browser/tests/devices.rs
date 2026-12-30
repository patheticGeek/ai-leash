//! Pages as on another device, in a real browser.

use super::*;

pub(super) fn page(path: &str, port: &str) -> Option<String> {
    const SEEN: &str = "const seen = () => ({
        size: [innerWidth, innerHeight], screen: [screen.width, screen.height],
        scale: Math.round(devicePixelRatio * 1000) / 1000,
        touches: navigator.maxTouchPoints, hasTouch: 'ontouchstart' in window,
        coarse: matchMedia('(pointer: coarse)').matches, hover: matchMedia('(hover: hover)').matches,
        name: navigator.userAgent, hints: navigator.userAgentData?.toJSON(),
        turned: screen.orientation.type,
      });";
    const TAPS: &str = "<style>body{margin:0}a,button,select{position:absolute;display:block;margin:0;width:120px;height:40px;left:20px}</style>
        <button style=top:100px>tap</button><select id=pick style=top:160px><option>a<option>b</select><div style=height:3000px></div>
        <script>window.heard = []; for (const type of ['touchstart','touchend','click','mousemove'])
          document.querySelector('button').addEventListener(type, () => heard.push(type));</script>";
    Some(match path {
        "/device" => format!(
            "<title>Device</title><meta name=viewport content='width=device-width'>{TAPS}
             <script>{SEEN} onmessage = (e) => {{ window.inner = e.data }};</script>
             <iframe src=http://127.0.0.1:{port}/device-frame></iframe>"
        ),
        "/device-frame" => format!(
            "<script>{SEEN} setInterval(() => parent.postMessage(seen(), '*'), 50)</script>"
        ),
        "/device-wide" => format!("<title>Wide</title>{TAPS}<script>{SEEN}</script>"),
        _ => return None,
    })
}

fn view(name: &str) -> View {
    let device = device(name).unwrap();
    View {
        width: device.width,
        height: device.height,
        emulated: Some(Emulated {
            device: Some(device),
            scale: device.scale,
            has_touch: device.has_touch,
        }),
        ..VIEW
    }
}

const TAP: &str = "touchstart,touchend,mousemove,click";

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn a_page_can_be_as_on_another_device() {
    let rig = Rig::new().await;
    rig.open_painted("/device").await;
    let before = rig.read("seen()").await;
    let phone = view("Pixel 9");
    rig.browser.show("t", phone);
    rig.becomes("innerWidth", 412.into()).await;
    // A site is told on its next page.
    let reloaded = rig.browser.history("t", HistoryAction::Reload).await;
    reloaded.unwrap();
    rig.becomes("window.inner?.name.includes('Pixel 9')", true.into())
        .await;
    let seen = rig.read("seen()").await;
    assert_eq!(seen["size"], json!([412, 924]));
    assert_eq!(seen["scale"], 2.625);
    assert_eq!(seen["touches"], 1);
    assert_eq!(seen["coarse"], true);
    assert_eq!(seen["hover"], false);
    assert_eq!(seen["turned"], "portrait-primary");
    assert_eq!(seen["hints"]["mobile"], true);
    assert_eq!(seen["hints"]["platform"], "Android");
    assert_ne!(seen["hints"]["brands"], json!([]));
    // So is what another site has in the page.
    assert_eq!(rig.read("window.inner.touches").await, 1);

    rig.frame("t", phone.width, phone.height).await;
    rig.click(60.0, 120.0);
    rig.becomes("heard.join()", TAP.into()).await;
    rig.click(60.0, 180.0);
    rig.becomes("pick.matches(':open')", true.into()).await;
    rig.click(200.0, 600.0);
    rig.becomes("pick.matches(':open')", false.into()).await;
    // A swipe scrolls.
    rig.mouse("move", 200.0, 600.0);
    rig.mouse("down", 200.0, 600.0);
    for y in 1..=10 {
        rig.mouse("drag", 200.0, 600.0 - f64::from(y) * 20.0);
        tokio::time::sleep(Duration::from_millis(16)).await;
    }
    rig.mouse("up", 200.0, 400.0);
    rig.becomes("scrollY > 100", true.into()).await;

    // Without a viewport tag it's laid out wide, and shrunk.
    let wide = rig.at("/device-wide");
    rig.browser.navigate("t", &wide).await.unwrap();
    rig.until("t", |state| state.title == "Wide" && !state.is_loading)
        .await;
    rig.becomes("visualViewport.scale < 0.5", true.into()).await;
    let shrunk = rig.read("visualViewport.scale").await.as_f64().unwrap();
    let is_told = || {
        let mut inner = rig.browser.lock();
        (inner.page("t").unwrap().shrunk - shrunk).abs() < 0.001
    };
    for _ in 0..100 {
        if is_told() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    rig.click(60.0 * shrunk, 120.0 * shrunk);
    rig.becomes("heard.join()", TAP.into()).await;

    rig.browser.show("t", VIEW);
    rig.open("t", "/device").await;
    rig.becomes("innerWidth", VIEW.width.into()).await;
    assert_eq!(rig.read("seen()").await, before);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agents_page_can_be_as_on_another_device() {
    let rig = Rig::new().await;
    let page = rig.agent().await;
    let phone = device("Pixel 9").unwrap();
    page.resize(phone.width, phone.height, Some(phone));
    let size = async |target: Option<&str>, is_full| {
        let taken = page.picture(target, is_full, false).await.unwrap();
        let picture = image::load_from_memory(&taken).unwrap();
        (picture.width(), picture.height())
    };
    for (path, whole) in [("/device", 412), ("/device-wide", 980)] {
        page.go(&rig.at(path)).await.unwrap();
        // One pixel per CSS pixel, as on every other page.
        assert_eq!(size(None, false).await, (412, 924));
        let (width, height) = size(None, true).await;
        assert!(width.abs_diff(whole) <= 1 && height >= 3000);
        let target = super::agent::find(&page, "button \"tap\"").await;
        assert_eq!(size(Some(&target), false).await, (120, 40));
        let click = crate::browser::Click {
            button: 0,
            count: 1,
            modifiers: Default::default(),
        };
        page.click(&target, click).await.unwrap();
        let link = rig.browser.link(&page.tab_id).unwrap();
        let read = json!({ "expression": "heard.join()", "returnByValue": true });
        let heard = link.call("Runtime.evaluate", read).await.unwrap();
        assert_eq!(heard["result"]["value"], "mousemove,click");
    }
}
