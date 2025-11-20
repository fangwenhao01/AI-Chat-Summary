/**
 * 文件同步管理器
 * 负责将对话记录同步到本地文件系统
 */

class FileSyncManager {
  constructor() {
    this.directoryHandle = null;
    this.isEnabled = false;
    this.syncInterval = 0; // 0 = 实时, >0 = 定时(分钟)
    this.lastSyncTime = null;
    this.debounceTimeout = null;
    this.conversationFileMap = new Map(); // conversationId -> 文件路径映射
    this.archiveFolderNames = new Map(); // conversationId -> 归档文件夹名称（处理重名）
  }

  /**
   * 初始化管理器
   */
  async initialize() {
    try {
      // 从存储中恢复配置
      const config = await this.loadConfig();
      this.isEnabled = config.enabled || false;
      this.syncInterval = config.interval || 0;
      this.lastSyncTime = config.lastSyncTime || null;

      // 尝试恢复目录句柄
      if (config.directoryHandleId) {
        try {
          this.directoryHandle = await this.restoreDirectoryHandle(config.directoryHandleId);
          console.log('AI-Chat-Summary: 文件同步管理器初始化成功');
        } catch (error) {
          console.warn('AI-Chat-Summary: 无法恢复目录句柄,需要重新授权', error);
        }
      }

      // 如果启用了同步,启动定时任务
      if (this.isEnabled && this.syncInterval > 0) {
        this.startPeriodicSync();
      }

      return true;
    } catch (error) {
      console.error('AI-Chat-Summary: 文件同步管理器初始化失败', error);
      return false;
    }
  }

  /**
   * 确保目录访问权限可用（智能恢复机制）
   * 这是主要的权限检查入口，会自动处理句柄失效的情况
   */
  async ensureDirectoryAccess() {
    try {
      // 1. 检查是否已有有效句柄
      if (this.directoryHandle) {
        try {
          const permission = await this.directoryHandle.queryPermission({ mode: 'readwrite' });
          if (permission === 'granted') {
            console.log('AI-Chat-Summary: 目录句柄有效，无需重新授权');
            return true;
          }
          console.log('AI-Chat-Summary: 目录句柄权限不足，尝试请求权限');
        } catch (error) {
          console.warn('AI-Chat-Summary: 目录句柄已失效', error);
          this.directoryHandle = null;
        }
      }

      // 2. 尝试从IndexedDB恢复句柄
      const config = await this.loadConfig();
      if (config.directoryHandleId) {
        try {
          console.log('AI-Chat-Summary: 尝试从IndexedDB恢复句柄');
          this.directoryHandle = await this.restoreDirectoryHandle(config.directoryHandleId);
          const permission = await this.directoryHandle.queryPermission({ mode: 'readwrite' });
          
          if (permission === 'granted') {
            console.log('AI-Chat-Summary: 句柄恢复成功');
            return true;
          } else if (permission === 'prompt') {
            // 尝试请求权限
            const requestResult = await this.directoryHandle.requestPermission({ mode: 'readwrite' });
            if (requestResult === 'granted') {
              console.log('AI-Chat-Summary: 权限请求成功');
              return true;
            }
          }
        } catch (error) {
          console.warn('AI-Chat-Summary: 无法恢复目录句柄', error);
          this.directoryHandle = null;
        }
      }

      // 3. 需要重新授权
      console.log('AI-Chat-Summary: 需要重新选择文件夹');
      return await this.requestDirectoryAccess();
    } catch (error) {
      console.error('AI-Chat-Summary: 确保目录访问失败', error);
      throw error;
    }
  }

  /**
   * 请求文件夹访问权限
   * 根据浏览器类型选择不同的授权方式
   */
  async requestDirectoryAccess() {
    try {
      // 检查浏览器是否支持 File System Access API
      if (!window.showDirectoryPicker) {
        throw new Error('您的浏览器不支持文件系统访问API。请使用Chrome 86+或Edge 86+浏览器。');
      }

      // 检测Edge浏览器
      const isEdge = this.detectEdgeBrowser();
      
      if (isEdge) {
        // Edge浏览器使用新窗口授权方案
        console.log('AI-Chat-Summary: 检测到Edge浏览器，使用新窗口授权方案');
        return await this.requestDirectoryAccessInNewWindow();
      } else {
        // Chrome等浏览器直接调用API
        console.log('AI-Chat-Summary: 直接调用showDirectoryPicker');
        return await this.requestDirectoryAccessDirect();
      }
    } catch (error) {
      console.error('AI-Chat-Summary: 请求目录访问权限失败', error);
      throw error;
    }
  }

  /**
   * 直接请求文件夹访问（Chrome等浏览器）
   */
  async requestDirectoryAccessDirect() {
    try {
      // 使用File System Access API选择目录
      this.directoryHandle = await window.showDirectoryPicker({
        mode: 'readwrite'
      });

      // 请求持久化权限
      const permission = await this.directoryHandle.requestPermission({ mode: 'readwrite' });
      
      if (permission === 'granted') {
        // 保存目录句柄
        await this.saveDirectoryHandle();
        console.log('AI-Chat-Summary: 目录访问权限已授予');
        return true;
      } else {
        console.warn('AI-Chat-Summary: 目录访问权限被拒绝');
        throw new Error('您拒绝了文件夹访问权限，无法启用同步功能。');
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        console.log('AI-Chat-Summary: 用户取消了目录选择');
        throw new Error('您取消了文件夹选择。');
      } else {
        throw error;
      }
    }
  }

  /**
   * 在新窗口中请求文件夹访问（Edge浏览器）
   */
  async requestDirectoryAccessInNewWindow() {
    return new Promise((resolve, reject) => {
      try {
        // 构建授权页面URL
        const authPageUrl = chrome.runtime.getURL('html/folder-auth.html');
        
        // 打开新窗口
        const authWindow = window.open(
          authPageUrl,
          'FolderAuthWindow',
          'width=600,height=700,popup=yes'
        );

        if (!authWindow) {
          reject(new Error('无法打开授权窗口，请检查浏览器弹窗设置'));
          return;
        }

        // 监听授权结果
        const handleMessage = async (event) => {
          if (event.data && event.data.type === 'FOLDER_AUTH_RESULT') {
            window.removeEventListener('message', handleMessage);
            
            if (event.data.success) {
              try {
                // 恢复句柄
                this.directoryHandle = await this.restoreDirectoryHandle(event.data.handleId);
                console.log('AI-Chat-Summary: 成功恢复文件夹句柄:', event.data.folderName);
                resolve(true);
              } catch (error) {
                console.error('AI-Chat-Summary: 恢复句柄失败', error);
                reject(new Error('授权成功但无法使用文件夹句柄'));
              }
            } else {
              reject(new Error(event.data.error || '授权失败'));
            }
          }
        };

        window.addEventListener('message', handleMessage);

        // 设置超时
        setTimeout(() => {
          if (authWindow && !authWindow.closed) {
            authWindow.close();
          }
          window.removeEventListener('message', handleMessage);
          reject(new Error('授权超时'));
        }, 60000); // 60秒超时

      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * 检测是否为Edge浏览器
   */
  detectEdgeBrowser() {
    return navigator.userAgent.includes('Edg/') || navigator.userAgent.includes('Edge/');
  }

  /**
   * 更改文件夹（主动重新选择）
   */
  async changeDirectory() {
    console.log('AI-Chat-Summary: 用户请求更改文件夹');
    // 清除当前句柄
    this.directoryHandle = null;
    // 请求新的授权
    return await this.requestDirectoryAccess();
  }

  /**
   * 保存目录句柄到IndexedDB
   */
  async saveDirectoryHandle() {
    try {
      // 使用chrome.storage.local保存句柄引用和文件夹名称
      const handleId = await this.persistDirectoryHandle(this.directoryHandle);
      await chrome.storage.local.set({
        'fileSync_directoryHandleId': handleId,
        'fileSync_directoryName': this.directoryHandle.name
      });
      console.log('AI-Chat-Summary: 目录句柄已保存，文件夹名:', this.directoryHandle.name);
    } catch (error) {
      console.error('AI-Chat-Summary: 保存目录句柄失败', error);
    }
  }

  /**
   * 持久化目录句柄(使用IndexedDB)
   */
  async persistDirectoryHandle(handle) {
    return new Promise((resolve, reject) => {
      const dbName = 'FileSyncDB';
      const storeName = 'handles';
      const request = indexedDB.open(dbName, 1);

      request.onerror = () => reject(request.error);
      
      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, { keyPath: 'id' });
        }
      };

      request.onsuccess = (event) => {
        const db = event.target.result;
        const transaction = db.transaction([storeName], 'readwrite');
        const store = transaction.objectStore(storeName);
        
        const handleId = 'mainDirectory';
        const putRequest = store.put({ id: handleId, handle: handle });
        
        putRequest.onsuccess = () => {
          db.close();
          resolve(handleId);
        };
        
        putRequest.onerror = () => {
          db.close();
          reject(putRequest.error);
        };
      };
    });
  }

  /**
   * 恢复目录句柄
   */
  async restoreDirectoryHandle(handleId) {
    return new Promise((resolve, reject) => {
      const dbName = 'FileSyncDB';
      const storeName = 'handles';
      const request = indexedDB.open(dbName, 1);

      request.onerror = () => reject(request.error);

      request.onsuccess = (event) => {
        const db = event.target.result;
        const transaction = db.transaction([storeName], 'readonly');
        const store = transaction.objectStore(storeName);
        const getRequest = store.get(handleId);

        getRequest.onsuccess = async () => {
          db.close();
          if (getRequest.result && getRequest.result.handle) {
            const handle = getRequest.result.handle;
            // 验证权限
            const permission = await handle.queryPermission({ mode: 'readwrite' });
            if (permission === 'granted') {
              resolve(handle);
            } else {
              reject(new Error('权限已撤销'));
            }
          } else {
            reject(new Error('未找到句柄'));
          }
        };

        getRequest.onerror = () => {
          db.close();
          reject(getRequest.error);
        };
      };
    });
  }

  /**
   * 加载配置
   */
  async loadConfig() {
    return new Promise((resolve) => {
      chrome.storage.local.get([
        'fileSync_enabled',
        'fileSync_interval',
        'fileSync_lastSyncTime',
        'fileSync_directoryHandleId',
        'fileSync_directoryName'
      ], (result) => {
        resolve({
          enabled: result.fileSync_enabled || false,
          interval: result.fileSync_interval || 0,
          lastSyncTime: result.fileSync_lastSyncTime || null,
          directoryHandleId: result.fileSync_directoryHandleId || null,
          directoryName: result.fileSync_directoryName || null
        });
      });
    });
  }

  /**
   * 保存配置
   */
  async saveConfig(config) {
    const data = {};
    if (config.enabled !== undefined) data.fileSync_enabled = config.enabled;
    if (config.interval !== undefined) data.fileSync_interval = config.interval;
    if (config.lastSyncTime !== undefined) data.fileSync_lastSyncTime = config.lastSyncTime;
    
    return new Promise((resolve) => {
      chrome.storage.local.set(data, () => {
        resolve();
      });
    });
  }

  /**
   * 启用/禁用同步
   */
  async setEnabled(enabled) {
    this.isEnabled = enabled;
    await this.saveConfig({ enabled });

    if (enabled && this.syncInterval > 0) {
      this.startPeriodicSync();
    } else if (!enabled) {
      this.stopPeriodicSync();
    }
  }

  /**
   * 设置同步间隔
   */
  async setSyncInterval(interval) {
    this.syncInterval = interval;
    await this.saveConfig({ interval });

    if (this.isEnabled && interval > 0) {
      this.startPeriodicSync();
    } else if (interval === 0) {
      this.stopPeriodicSync();
    }
  }

  /**
   * 启动定时同步
   */
  startPeriodicSync() {
    this.stopPeriodicSync();
    
    if (this.syncInterval > 0) {
      // 使用chrome.alarms API
      if (chrome.alarms && chrome.alarms.create) {
        chrome.alarms.create('fileSync', {
          periodInMinutes: this.syncInterval
        });
        console.log(`AI-Chat-Summary: 定时同步已启动,间隔${this.syncInterval}分钟`);
      } else {
        console.warn('AI-Chat-Summary: chrome.alarms API 不可用,无法启动定时同步');
      }
    }
  }

  /**
   * 停止定时同步
   */
  stopPeriodicSync() {
    if (chrome.alarms && chrome.alarms.clear) {
      chrome.alarms.clear('fileSync');
    }
  }

  /**
   * 同步所有对话(手动触发)
   */
  async syncAllConversations() {
    try {
      // 确保有有效的目录访问权限（自动处理句柄失效）
      console.log('AI-Chat-Summary: 检查目录访问权限...');
      const hasAccess = await this.ensureDirectoryAccess();
      
      if (!hasAccess) {
        throw new Error('无法获取文件夹访问权限');
      }

      console.log('AI-Chat-Summary: 开始同步所有对话');
      
      // 获取所有对话
      const response = await chrome.runtime.sendMessage({ type: 'getAllConversations' });
      const conversations = response?.conversations || [];

      if (conversations.length === 0) {
        console.log('AI-Chat-Summary: 没有对话需要同步');
        return { synced: 0, total: 0 };
      }

      let synced = 0;
      for (const conversation of conversations) {
        try {
          await this.syncConversation(conversation);
          synced++;
        } catch (error) {
          console.error(`AI-Chat-Summary: 同步对话失败 ${conversation.conversationId}`, error);
        }
      }

      // 更新最后同步时间
      this.lastSyncTime = new Date().toISOString();
      await this.saveConfig({ lastSyncTime: this.lastSyncTime });

      console.log(`AI-Chat-Summary: 同步完成,共${synced}/${conversations.length}条对话`);
      return { synced, total: conversations.length };
    } catch (error) {
      console.error('AI-Chat-Summary: 同步所有对话失败', error);
      throw error;
    }
  }

  /**
   * 同步单个对话（按日期分组，增量检测）
   */
  async syncConversation(conversation, isRealtime = false) {
    if (!this.directoryHandle) {
      return;
    }

    try {
      console.log(`AI-Chat-Summary: 💾 同步对话: ${conversation.title || '未命名'}`);
      console.log(`AI-Chat-Summary:   ID: ${conversation.conversationId}`);
      
      // 1. 按日期分组消息
      const groups = this.groupMessagesByDate(conversation);
      const dates = Array.from(groups.keys()).sort();
      const dayNumbers = this.calculateDayNumbers(dates);
      
      console.log(`AI-Chat-Summary:   共 ${dates.length} 天的对话`);
      
      if (dates.length === 0) {
        console.warn(`AI-Chat-Summary:   ⚠️ 没有消息，跳过同步`);
        return;
      }
      
      let updatedCount = 0;
      let skippedCount = 0;
      
      // 2. 为每一天检查并生成文件
      for (const date of dates) {
        const dayNumber = dayNumbers.get(date);
        const messagesOfDay = groups.get(date);
        const messageCount = messagesOfDay.length;
        
        // 检查"每日对话"是否需要更新
        const needsDailyUpdate = await this.needsUpdate(
          conversation,
          date,
          dayNumber,
          messageCount,
          '每日对话'
        );
        
        if (needsDailyUpdate) {
          // 生成"每日对话"文件（包含完整信息）
          const dailyContent = this.formatDailyMarkdown(conversation, date, dayNumber, messagesOfDay, dates.length);
          const dailyPath = this.getDailyPath(conversation, date, dayNumber, messageCount);
          await this.writeFileWithCleanup(dailyPath, dailyContent, conversation, date, dayNumber, '每日对话');
          console.log(`AI-Chat-Summary:   ✓ 第${dayNumber}天: ${dailyPath}`);
          updatedCount++;
        } else {
          console.log(`AI-Chat-Summary:   ⊙ 第${dayNumber}天: 已是最新，跳过`);
          skippedCount++;
        }
        
        // 检查"对话归档"是否需要更新
        const needsArchiveUpdate = await this.needsUpdate(
          conversation,
          date,
          dayNumber,
          messageCount,
          '对话归档'
        );
        
        if (needsArchiveUpdate) {
          // 生成"对话归档"文件（简化版）
          const archiveContent = this.formatArchiveMarkdown(conversation, date, dayNumber, messagesOfDay);
          const archivePath = await this.getArchivePath(conversation, date, dayNumber, messageCount);
          await this.writeFileWithCleanup(archivePath, archiveContent, conversation, date, dayNumber, '对话归档');
          console.log(`AI-Chat-Summary:   ✓ 归档: ${archivePath}`);
        }
      }
      
      console.log(`AI-Chat-Summary: ✓ 对话同步完成 ${conversation.conversationId} (更新${updatedCount}个，跳过${skippedCount}个)`);
    } catch (error) {
      console.error(`AI-Chat-Summary: ✗ 同步对话失败 ${conversation.conversationId}`, error);
      throw error;
    }
  }

  /**
   * 按日期分组消息
   */
  groupMessagesByDate(conversation) {
    const groups = new Map();
    
    if (!conversation.messages || conversation.messages.length === 0) {
      return groups;
    }
    
    console.log(`AI-Chat-Summary: [日期分组] 开始分组 ${conversation.messages.length} 条消息`);
    
    conversation.messages.forEach((message, index) => {
      const timestamp = message.timestamp || message.createdAt;
      if (!timestamp) {
        console.warn(`AI-Chat-Summary: [日期分组] 消息 ${index} 没有时间戳`);
        return;
      }
      
      // 提取日期部分 (YYYY-MM-DD)
      const date = timestamp.substring(0, 10);
      
      // 打印前3条和后3条消息的日期提取情况
      if (index < 3 || index >= conversation.messages.length - 3) {
        console.log(`AI-Chat-Summary: [日期分组] 消息 ${index}: timestamp="${timestamp}" → date="${date}"`);
      }
      
      if (!groups.has(date)) {
        groups.set(date, []);
        console.log(`AI-Chat-Summary: [日期分组] 发现新日期: ${date}`);
      }
      groups.get(date).push(message);
    });
    
    // 输出分组结果
    console.log(`AI-Chat-Summary: [日期分组] 分组完成，共 ${groups.size} 天:`);
    for (const [date, messages] of groups.entries()) {
      console.log(`AI-Chat-Summary:   ${date}: ${messages.length} 条消息`);
    }
    
    return groups;
  }

  /**
   * 计算天数映射
   */
  calculateDayNumbers(dates) {
    const dayNumbers = new Map();
    dates.forEach((date, index) => {
      dayNumbers.set(date, index + 1);
    });
    return dayNumbers;
  }

  /**
   * 获取"每日对话"文件路径
   */
  getDailyPath(conversation, date, dayNumber, messageCount) {
    const platform = this.getPlatformName(conversation.platform);
    const title = this.sanitizeFilename(conversation.title || '未命名对话');
    const filename = `${title}_第${dayNumber}天_${messageCount}条消息.md`;
    
    return `每日对话/${date}/${platform}/${filename}`;
  }

  /**
   * 获取"对话归档"文件路径（处理同名冲突）
   */
  async getArchivePath(conversation, date, dayNumber, messageCount) {
    const title = this.sanitizeFilename(conversation.title || '未命名对话');
    const conversationId = conversation.conversationId;
    
    // 如果已经有映射，直接使用
    if (this.archiveFolderNames.has(conversationId)) {
      const folderName = this.archiveFolderNames.get(conversationId);
      const filename = `${date}_第${dayNumber}天_${messageCount}条消息.md`;
      return `对话归档/${folderName}/${filename}`;
    }
    
    // 检查同名冲突并获取唯一文件夹名
    const folderName = await this.resolveArchiveFolderName(title, conversationId);
    this.archiveFolderNames.set(conversationId, folderName);
    
    const filename = `${date}_第${dayNumber}天_${messageCount}条消息.md`;
    return `对话归档/${folderName}/${filename}`;
  }

  /**
   * 解决归档文件夹名称冲突（使用(2)、(3)等后缀）
   */
  async resolveArchiveFolderName(title, conversationId) {
    try {
      const archiveDir = await this.directoryHandle.getDirectoryHandle('对话归档', { create: true });
      
      // 先尝试原始名称
      let folderName = title;
      let suffix = 1;
      
      while (true) {
        try {
          const testDir = await archiveDir.getDirectoryHandle(folderName, { create: false });
          
          // 文件夹存在，检查是否是同一个对话（读取ID文件）
          try {
            const idFile = await testDir.getFileHandle('.conversation_id', { create: false });
            const file = await idFile.getFile();
            const storedId = await file.text();
            
            if (storedId === conversationId) {
              // 是同一个对话，直接使用
              return folderName;
            }
          } catch {
            // 没有ID文件，认为是旧版本，直接使用
            return folderName;
          }
          
          // 不是同一个对话，尝试下一个后缀
          suffix++;
          folderName = `${title}(${suffix})`;
          
        } catch (error) {
          // 文件夹不存在，可以使用这个名称
          // 创建文件夹并写入ID
          const newDir = await archiveDir.getDirectoryHandle(folderName, { create: true });
          const idFileHandle = await newDir.getFileHandle('.conversation_id', { create: true });
          const writable = await idFileHandle.createWritable();
          await writable.write(conversationId);
          await writable.close();
          
          return folderName;
        }
      }
    } catch (error) {
      console.error('AI-Chat-Summary: 解决文件夹名称冲突失败', error);
      // 回退到简单方案
      return title;
    }
  }

  /**
   * 检查文件是否需要更新（增量检测）
   * @param {Object} conversation - 对话对象
   * @param {string} date - 日期
   * @param {number} dayNumber - 天数
   * @param {number} messageCount - 消息数量
   * @param {string} dirType - 目录类型（'每日对话' 或 '对话归档'）
   * @returns {Promise<boolean>} - 是否需要更新
   */
  async needsUpdate(conversation, date, dayNumber, messageCount, dirType) {
    try {
      const platform = this.getPlatformName(conversation.platform);
      const title = this.sanitizeFilename(conversation.title || '未命名对话');
      
      // 根据目录类型构建不同的文件名格式
      let expectedFilename;
      let fileDir;
      let folderPath;
      
      if (dirType === '每日对话') {
        // 每日对话文件名: {对话标题}_第X天_X条消息.md
        expectedFilename = `${title}_第${dayNumber}天_${messageCount}条消息.md`;
        
        // 每日对话路径: 每日对话/{日期}/{平台}/
        const dailyDir = await this.directoryHandle.getDirectoryHandle('每日对话', { create: true });
        const dateDir = await dailyDir.getDirectoryHandle(date, { create: true });
        fileDir = await dateDir.getDirectoryHandle(platform, { create: true });
        folderPath = `每日对话/${date}/${platform}`;
      } else {
        // 对话归档文件名: {日期}_第X天_X条消息.md
        expectedFilename = `${date}_第${dayNumber}天_${messageCount}条消息.md`;
        
        // 对话归档路径: 对话归档/{对话标题}/
        const archiveDir = await this.directoryHandle.getDirectoryHandle('对话归档', { create: true });
        const folderName = await this.resolveArchiveFolderName(title, conversation.conversationId);
        fileDir = await archiveDir.getDirectoryHandle(folderName, { create: true });
        folderPath = `对话归档/${folderName}`;
      }
      
      console.log(`AI-Chat-Summary: [增量检测] ${dirType}`);
      console.log(`AI-Chat-Summary:   目录: ${folderPath}`);
      console.log(`AI-Chat-Summary:   查找文件: ${expectedFilename}`);
      
      // 检查预期文件名是否存在
      try {
        await fileDir.getFileHandle(expectedFilename, { create: false });
        // 文件存在且文件名匹配，无需更新
        console.log(`AI-Chat-Summary:   结果: 文件已存在 → 跳过`);
        return false;
      } catch {
        // 文件不存在，需要更新
        console.log(`AI-Chat-Summary:   结果: 文件不存在 → 需要更新`);
        return true;
      }
    } catch (error) {
      console.warn(`AI-Chat-Summary: 检查文件更新状态失败: ${error.message}`);
      console.warn(`AI-Chat-Summary:   出错默认需要更新`);
      // 出错时默认需要更新
      return true;
    }
  }

  /**
   * 写入文件并清理旧文件
   * @param {string} path - 文件路径
   * @param {string} content - 文件内容
   * @param {Object} conversation - 对话对象
   * @param {string} date - 日期
   * @param {number} dayNumber - 天数
   * @param {string} dirType - 目录类型（'每日对话' 或 '对话归档'）
   */
  async writeFileWithCleanup(path, content, conversation, date, dayNumber, dirType) {
    try {
      const platform = this.getPlatformName(conversation.platform);
      const title = this.sanitizeFilename(conversation.title || '未命名对话');
      
      let fileDir;
      
      if (dirType === '每日对话') {
        const dailyDir = await this.directoryHandle.getDirectoryHandle('每日对话', { create: true });
        const dateDir = await dailyDir.getDirectoryHandle(date, { create: true });
        fileDir = await dateDir.getDirectoryHandle(platform, { create: true });
      } else {
        const archiveDir = await this.directoryHandle.getDirectoryHandle('对话归档', { create: true });
        const folderName = await this.resolveArchiveFolderName(title, conversation.conversationId);
        fileDir = await archiveDir.getDirectoryHandle(folderName, { create: true });
      }
      
      // 删除该对话在该日期的旧文件（不同消息数的版本）
      const pattern = dirType === '每日对话' 
        ? `${title}_第${dayNumber}天_`
        : `${date}_第${dayNumber}天_`;
      
      for await (const entry of fileDir.values()) {
        if (entry.kind === 'file' && entry.name.startsWith(pattern) && entry.name.endsWith('.md')) {
          try {
            await fileDir.removeEntry(entry.name);
            console.log(`AI-Chat-Summary:   🗑️ 删除旧文件: ${entry.name}`);
          } catch (error) {
            console.warn(`AI-Chat-Summary:   ⚠️ 无法删除旧文件 ${entry.name}: ${error.message}`);
          }
        }
      }
      
      // 写入新文件
      await this.writeFile(path, content);
    } catch (error) {
      console.error(`AI-Chat-Summary: 写入文件并清理失败: ${error.message}`);
      throw error;
    }
  }

  /**
   * 获取对话日期
   */
  getConversationDate(conversation) {
    const dateStr = conversation.updatedAt || conversation.createdAt || new Date().toISOString();
    const date = new Date(dateStr);
    const formatted = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    
    console.log(`AI-Chat-Summary: 对话日期 - 原始时间:${dateStr}, 格式化:${formatted}`);
    
    return formatted;
  }

  /**
   * 获取平台名称
   */
  getPlatformName(platform) {
    const names = {
      'chatgpt': 'ChatGPT',
      'deepseek': 'DeepSeek',
      'gemini': 'Gemini',
      'claude': 'Claude',
      'yuanbao': '腾讯元宝',
      'doubao': '豆包'
    };
    return names[platform] || platform;
  }

  /**
   * 清理文件名
   */
  sanitizeFilename(filename) {
    return filename
      .replace(/[<>:"/\\|?*]/g, '_')
      .replace(/\s+/g, '_')
      .substring(0, 50);
  }

  /**
   * 格式化"每日对话"Markdown（包含完整对话索引）
   */
  formatDailyMarkdown(conversation, date, dayNumber, messages, totalDays) {
    let md = `# ${conversation.title || '未命名对话'}\n\n`;
    
    // 对话索引
    md += `## 📊 对话索引\n\n`;
    md += `- **平台**: ${this.getPlatformName(conversation.platform)}\n`;
    md += `- **对话ID**: ${conversation.conversationId}\n`;
    md += `- **总天数**: ${totalDays}天\n`;
    md += `- **总消息数**: ${conversation.messages?.length || 0}条\n`;
    if (conversation.link) {
      md += `- **对话链接**: ${conversation.link}\n`;
    }
    md += `- **创建时间**: ${this.formatDateTime(conversation.createdAt)}\n`;
    md += `- **最后更新**: ${this.formatDateTime(conversation.updatedAt)}\n\n`;
    md += `---\n\n`;
    
    // 当天对话内容
    md += `## 💬 ${date} 的对话内容（第${dayNumber}天，${messages.length}条消息）\n\n`;
    
    messages.forEach((message) => {
      const sender = message.sender === 'user' ? '👤 用户' : '🤖 AI';
      const timestamp = message.timestamp || message.createdAt;
      const time = timestamp ? this.formatTime(timestamp) : '';
      
      md += `### ${sender} [${time}]\n\n`;
      
      // 思考过程
      if (message.thinking) {
        md += `<details>\n<summary>💭 思考过程</summary>\n\n`;
        md += `${message.thinking}\n\n`;
        md += `</details>\n\n`;
      }
      
      md += `${message.content}\n\n`;
      md += `---\n\n`;
    });
    
    return md;
  }

  /**
   * 格式化"对话归档"Markdown（简化版）
   */
  formatArchiveMarkdown(conversation, date, dayNumber, messages) {
    let md = `# ${conversation.title || '未命名对话'}\n\n`;
    
    md += `## 📊 对话信息\n\n`;
    md += `- **平台**: ${this.getPlatformName(conversation.platform)}\n`;
    md += `- **对话ID**: ${conversation.conversationId}\n`;
    md += `- **日期**: ${date} (第${dayNumber}天)\n`;
    md += `- **消息数**: ${messages.length}条\n`;
    if (conversation.link) {
      md += `- **对话链接**: ${conversation.link}\n`;
    }
    md += `\n---\n\n`;
    
    // 当天对话内容
    md += `## 💬 对话内容\n\n`;
    
    messages.forEach((message) => {
      const sender = message.sender === 'user' ? '👤 用户' : '🤖 AI';
      const timestamp = message.timestamp || message.createdAt;
      const time = timestamp ? this.formatTime(timestamp) : '';
      
      md += `### ${sender} [${time}]\n\n`;
      
      if (message.thinking) {
        md += `<details>\n<summary>💭 思考过程</summary>\n\n`;
        md += `${message.thinking}\n\n`;
        md += `</details>\n\n`;
      }
      
      md += `${message.content}\n\n`;
      md += `---\n\n`;
    });
    
    return md;
  }

  /**
   * 格式化时间（仅时分秒）
   */
  formatTime(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
  }

  /**
   * 格式化日期时间
   */
  formatDateTime(dateStr) {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
  }

  /**
   * 写入文件
   */
  async writeFile(path, content) {
    console.log(`AI-Chat-Summary: 📁 writeFile 开始 - 路径: ${path}`);
    const parts = path.split('/');
    const filename = parts.pop();
    
    console.log(`AI-Chat-Summary:   目录部分: [${parts.join(', ')}]`);
    console.log(`AI-Chat-Summary:   文件名: ${filename}`);
    console.log(`AI-Chat-Summary:   内容长度: ${content.length} 字符`);
    
    try {
      // 创建目录结构
      console.log(`AI-Chat-Summary: 🔨 创建目录结构...`);
      let currentDir = this.directoryHandle;
      console.log(`AI-Chat-Summary:   起始目录: ${currentDir.name}`);
      
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        console.log(`AI-Chat-Summary:   [${i+1}/${parts.length}] 获取/创建目录: ${part}`);
        try {
          currentDir = await currentDir.getDirectoryHandle(part, { create: true });
          console.log(`AI-Chat-Summary:     ✓ 成功 (${currentDir.name})`);
        } catch (error) {
          console.error(`AI-Chat-Summary:     ✗ 失败: ${error.message}`);
          throw error;
        }
      }
      
      console.log(`AI-Chat-Summary: ✓ 目录结构创建完成，当前目录: ${currentDir.name}`);
      
      // 写入文件
      console.log(`AI-Chat-Summary: 📝 创建文件句柄: ${filename}`);
      const fileHandle = await currentDir.getFileHandle(filename, { create: true });
      console.log(`AI-Chat-Summary:   ✓ 文件句柄已获取`);
      
      console.log(`AI-Chat-Summary: ✍️ 创建可写流...`);
      const writable = await fileHandle.createWritable();
      console.log(`AI-Chat-Summary:   ✓ 可写流已创建`);
      
      console.log(`AI-Chat-Summary: 💾 写入内容...`);
      await writable.write(content);
      console.log(`AI-Chat-Summary:   ✓ 内容已写入`);
      
      console.log(`AI-Chat-Summary: 🔒 关闭文件流...`);
      await writable.close();
      console.log(`AI-Chat-Summary:   ✓ 文件流已关闭`);
      
      console.log(`AI-Chat-Summary: ✓ writeFile 完成 - ${path}`);
    } catch (error) {
      console.error(`AI-Chat-Summary: ✗ writeFile 失败 - ${path}`);
      console.error(`AI-Chat-Summary:   错误类型: ${error.name}`);
      console.error(`AI-Chat-Summary:   错误消息: ${error.message}`);
      console.error(`AI-Chat-Summary:   完整错误:`, error);
      
      // 如果是状态缓存错误，尝试刷新目录句柄
      if (error.message.includes('state cached') || error.message.includes('state had changed')) {
        console.warn(`AI-Chat-Summary: ⚠️ 检测到缓存状态错误，可能需要重新授权文件夹`);
        console.warn(`AI-Chat-Summary: 💡 建议: 在"实时同步"页面点击"更改文件夹"重新授权`);
      }
      
      throw error;
    }
  }

  /**
   * 读取文件
   */
  async readFile(path) {
    const parts = path.split('/');
    const filename = parts.pop();
    
    let currentDir = this.directoryHandle;
    for (const part of parts) {
      try {
        currentDir = await currentDir.getDirectoryHandle(part);
      } catch (error) {
        throw new Error(`目录不存在: ${part}`);
      }
    }
    
    const fileHandle = await currentDir.getFileHandle(filename);
    const file = await fileHandle.getFile();
    return await file.text();
  }

  /**
   * 实时同步(带防抖)
   */
  realtimeSync(conversation) {
    if (!this.isEnabled || this.syncInterval !== 0 || !this.directoryHandle) {
      return;
    }

    // 防抖处理
    if (this.debounceTimeout) {
      clearTimeout(this.debounceTimeout);
    }

    this.debounceTimeout = setTimeout(async () => {
      try {
        await this.syncConversation(conversation, true);
      } catch (error) {
        console.error('AI-Chat-Summary: 实时同步失败', error);
      }
    }, 2000); // 2秒防抖
  }

  /**
   * 检查是否有权限
   */
  async checkPermission() {
    if (!this.directoryHandle) {
      return false;
    }

    try {
      const permission = await this.directoryHandle.queryPermission({ mode: 'readwrite' });
      return permission === 'granted';
    } catch (error) {
      return false;
    }
  }

  /**
   * 获取状态信息
   */
  async getStatus() {
    const config = await this.loadConfig();
    return {
      isEnabled: this.isEnabled,
      hasPermission: !!this.directoryHandle,
      syncInterval: this.syncInterval,
      lastSyncTime: this.lastSyncTime,
      directoryName: config.directoryName || null,
      hasStoredHandle: !!config.directoryHandleId
    };
  }
}

// 导出
if (typeof window !== 'undefined') {
  window.FileSyncManager = FileSyncManager;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FileSyncManager;
}

