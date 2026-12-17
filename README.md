# Hordepower · 一路狂飙 (试玩版 / playable build)

**Play: https://coomteng.github.io/yilu-kuangbiao-play/**

Languages: English · Deutsch · Français · Italiano · 中文. The game picks your browser's language on first load; switch it with the language button at the top right of the garage. To force one, add `?lang=en`, `?lang=de`, `?lang=fr`, `?lang=it` or `?lang=zh` to the link.

## English

*Hordepower* is a top-down horde-survival roguelike that runs in the browser. Drive an armed car through zombie hordes in the wasteland, pick one of three upgrades on every level-up, and spend coins in the garage to upgrade the car. Five stages with bosses, 11 weapons, 2 fusion skills, 8 car mods, 6 upgradable parts and 5 car tiers.

Controls: drag on the touchscreen or with the mouse to steer; WASD or arrow keys; tap a card or press 1 / 2 / 3 to pick an upgrade; Esc to pause. Your save lives in the browser's localStorage. No sound.

Difficulty: choose Easy / Normal / Hard at the bottom of the garage. Add `?debug=1` to the link to show the frame rate in the bottom-right corner.

Experimental: add `?renderer=3d` for a work-in-progress 3D view (tilted camera, 3D zombies and car). It is a prototype: the car, car parts and several effects are not modelled yet. Without the parameter the game is unchanged.

This is a fan recreation of the gameplay of a Chinese mini-game, built from one advertisement screenshot and public descriptions. It is not the original game. It contains no assets from the original. The art is drawn by the game's own code, with one exception: the enemy models of the experimental 3D view are adapted from the *Zombie Apocalypse Kit* by Quaternius (CC BY 3.0 / CC0) — sources, licences and the changes made are listed in [`src/render/models/README.md`](src/render/models/README.md). The English, German, French and Italian texts were not reviewed by native speakers; corrections are welcome.

## 中文

俯视角"割草 + 肉鸽"网页游戏: 开一辆武装汽车在末日废土上杀怪, 升级时技能三选一, 在车库用金币升级汽车。按一张广告截屏和公开描述复刻玩法, 不是原作; 不含原游戏的任何素材。美术由游戏自己的代码绘制, 只有一个例外: 试验性 3D 画面里怪的模型改自 Quaternius 的 Zombie Apocalypse Kit (CC BY 3.0 / CC0), 出处、授权和改动见 [`src/render/models/README.md`](src/render/models/README.md)。没有声音。

操作: 触屏或鼠标拖动 = 摇杆; WASD / 方向键; 三选一点卡片或按 1 / 2 / 3; Esc 暂停。存档在浏览器的 localStorage 里。

难度: 车库底部选 简单 / 普通 / 困难。语言: 车库右上角的按钮。链接后面加 `?debug=1` 会在右下角显示帧率和画法。

试验: 链接后面加 `?renderer=3d` 是做到一半的 3D 画面 (斜视相机, 怪是 3D 丧尸, 车是 3D 模型)。只是原型: 车、汽车部件和一部分特效还没做。不加这个参数时游戏和以前一样。

---

这个仓库只放可运行的文件 (index.html 和 src/), 由源码仓库的提交 2a70895 导出。
This repository only holds the runnable files, exported from commit 2a70895 of the source repository.
