"""Run with Python Playwright and Chromium after npm run build and npm start.
Set PORT for the local server and optionally EVIDENCE for screenshots.
"""
import os
import shutil
import unittest
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class PanelRegression(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=shutil.which("chromium"),
            args=["--no-proxy-server", "--host-resolver-rules="
                  "MAP hk.keylife.cyou 127.0.0.1, MAP keylife.cyou 127.0.0.1"],
        )
        cls.addClassCleanup(cls.browser.close)

    def check_site(self, host, width, height):
        mobile = width < 500
        base = f"http://{host}:{int(os.getenv('PORT', '3000'))}"
        p = self.browser.new_page(viewport=dict(width=width, height=height),
                                  is_mobile=mobile, has_touch=mobile, locale="zh-CN")
        self.addCleanup(p.close)
        p.set_default_timeout(5000)
        p.route("**/*", lambda r: r.continue_() if r.request.method == "GET"
                and r.request.url.startswith(base + "/") else r.abort())
        key = p.keyboard.press

        def snap(name):
            if out := os.getenv("EVIDENCE"):
                p.screenshot(path=Path(out) / f"{host}-{width}-{name}.png")

        def cycle(trigger, panel, name):
            expect(panel).to_be_visible()
            controls = panel.locator("button:enabled:visible,input:enabled:visible")
            expect(controls.first).to_be_focused()
            box = panel.bounding_box()
            self.assertGreaterEqual(min(box["x"], box["y"]), 0)
            self.assertLessEqual(box["y"] + box["height"], height)
            self.assertLessEqual(box["x"] + box["width"], width)
            snap(name)
            key("Shift+Tab")
            expect(controls.last).to_be_focused()
            key("Tab")
            expect(controls.first).to_be_focused()
            key("Escape")
            expect(panel).to_be_hidden()
            expect(trigger).to_be_focused()
            print(host, width, name, box, "cycle + Esc OK", flush=True)

        p.goto(base + "/")
        buttons = p.locator("main button[aria-expanded]")
        expect(buttons).to_have_count(7)
        for i, name in enumerate(["model", "reference", "frame", "count",
                                  "duration", "effect", "at"]):
            trigger = buttons.nth(i)
            trigger.tap() if mobile else trigger.click()
            cycle(trigger, p.locator("#video-picker" if not i else "[data-video-panel]"), name)
        if mobile:
            bar = p.locator('.video-actions [aria-controls="video-picker"]')
            bar.tap()
            cycle(bar, p.locator("#video-picker"), "bottom")

        p.goto(base + "/language")
        trigger = p.get_by_label("切换模型", exact=True)
        trigger.tap() if mobile else trigger.click()
        cycle(trigger, p.locator(".language-picker"), "language")

        p.goto(base + "/canvas")
        add = (p.locator('button[aria-label="添加节点"]') if mobile else
               p.locator("nav button").filter(has_text="添加节点").first)
        expect(add).to_be_visible()
        before = add.bounding_box()
        self.assertGreaterEqual(min(before["x"], before["y"]), 0)
        self.assertLessEqual(before["x"] + before["width"], width)
        self.assertLessEqual(before["y"] + before["height"], height)
        add.focus()
        snap("before")
        key("Enter")
        panel = p.locator("#canvas-add-menu")
        expect(panel).to_be_visible()
        self.assertEqual(before, add.bounding_box())
        cycle(add, panel, "add")
        self.assertEqual(before, add.bounding_box())
        snap("after")
        print(host, width, "stable", before, flush=True)


def case(host, w, h):
    return lambda self: self.check_site(host, w, h)


for site in ("keylife.cyou", "hk.keylife.cyou"):
    for w, h in ((1363, 936), (390, 844), (360, 800)):
        setattr(PanelRegression, f"test_{site.replace('.', '_')}_{w}", case(site, w, h))

if __name__ == "__main__":
    unittest.main(verbosity=2)
