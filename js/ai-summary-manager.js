/**
 * AI整理管理器
 * 负责定时整理对话记录并生成总结
 */

class AISummaryManager {
  constructor(fileSyncManager) {
    this.fileSyncManager = fileSyncManager;
    this.provider = null;
    this.isEnabled = false;
    this.mode = 'DAILY'; // 'DAILY' | 'INTERVAL'
    this.time = '18:00';
    this.intervalHours = 6;
    this.range = 'TODAY'; // 'TODAY' | 'RECENT_3_DAYS'
    this.lastSummaryTime = null;
    this.apiKey = '';
    this.providerType = 'deepseek';
    this.endpoint = '';
    this.model = '';
    this.temperature = 0.7;
    this.maxTokens = 2000;
  }

  /**
   * 初始化管理器
   */
  async initialize() {
    try {
      // 从存储中恢复配置
      const config = await this.loadConfig();
      this.isEnabled = config.enabled || false;
      this.mode = config.mode || 'DAILY';
      this.time = config.time || '18:00';
      this.intervalHours = config.intervalHours || 6;
      this.range = config.range || 'TODAY';
      this.lastSummaryTime = config.lastSummaryTime || null;
      this.apiKey = config.apiKey || '';
      this.providerType = config.provider || 'deepseek';
      this.endpoint = config.endpoint || '';
      this.model = config.model || '';
      this.temperature = config.temperature !== undefined ? config.temperature : 0.7;
      this.maxTokens = config.maxTokens !== undefined ? config.maxTokens : 2000;

      // 初始化AI提供商
      if (this.apiKey) {
        this.initializeProvider(this.providerType, this.apiKey, {
          endpoint: this.endpoint,
          model: this.model,
          temperature: this.temperature,
          maxTokens: this.maxTokens
        });
      }

      // 如果启用了自动整理,启动定时任务
      if (this.isEnabled) {
        this.startScheduledSummary();
      }

      // 启动时检查是否需要补偿整理
      this.checkMissedSummaries();

      console.log('AI-Chat-Summary: AI整理管理器初始化成功');
      return true;
    } catch (error) {
      console.error('AI-Chat-Summary: AI整理管理器初始化失败', error);
      return false;
    }
  }

  /**
   * 初始化AI提供商
   */
  initializeProvider(providerType, apiKey, config = {}) {
    this.providerType = providerType;
    this.apiKey = apiKey;
    
    if (config.endpoint) this.endpoint = config.endpoint;
    if (config.model) this.model = config.model;
    if (config.temperature !== undefined) this.temperature = config.temperature;
    if (config.maxTokens !== undefined) this.maxTokens = config.maxTokens;

    const providerConfig = {
      endpoint: this.endpoint || undefined,
      model: this.model || undefined,
      temperature: this.temperature,
      maxTokens: this.maxTokens
    };

    switch (providerType) {
      case 'deepseek':
        this.provider = new DeepSeekProvider(apiKey, providerConfig);
        break;
      case 'openai':
        this.provider = new OpenAIProvider(apiKey, providerConfig);
        break;
      case 'claude':
        this.provider = new ClaudeProvider(apiKey, providerConfig);
        break;
      default:
        throw new Error(`不支持的AI提供商: ${providerType}`);
    }

    console.log(`AI-Chat-Summary: AI提供商已设置为 ${this.provider.name}`);
  }

  /**
   * 加载配置
   */
  async loadConfig() {
    return new Promise((resolve) => {
      chrome.storage.local.get([
        'aiSummary_enabled',
        'aiSummary_mode',
        'aiSummary_time',
        'aiSummary_intervalHours',
        'aiSummary_range',
        'aiSummary_lastSummaryTime',
        'aiSummary_apiKey',
        'aiSummary_provider',
        'aiSummary_endpoint',
        'aiSummary_model',
        'aiSummary_temperature',
        'aiSummary_maxTokens'
      ], (result) => {
        // 解密API Key(简单base64,实际应用应使用更安全的方法)
        let apiKey = result.aiSummary_apiKey || '';
        if (apiKey) {
          try {
            apiKey = atob(apiKey);
          } catch (e) {
            console.warn('AI-Chat-Summary: 解密API Key失败');
          }
        }

        resolve({
          enabled: result.aiSummary_enabled || false,
          mode: result.aiSummary_mode || 'DAILY',
          time: result.aiSummary_time || '18:00',
          intervalHours: result.aiSummary_intervalHours || 6,
          range: result.aiSummary_range || 'TODAY',
          lastSummaryTime: result.aiSummary_lastSummaryTime || null,
          apiKey: apiKey,
          provider: result.aiSummary_provider || 'deepseek',
          endpoint: result.aiSummary_endpoint || '',
          model: result.aiSummary_model || '',
          temperature: result.aiSummary_temperature !== undefined ? result.aiSummary_temperature : 0.7,
          maxTokens: result.aiSummary_maxTokens !== undefined ? result.aiSummary_maxTokens : 2000
        });
      });
    });
  }

  /**
   * 保存配置
   */
  async saveConfig(config) {
    const data = {};
    if (config.enabled !== undefined) data.aiSummary_enabled = config.enabled;
    if (config.mode !== undefined) data.aiSummary_mode = config.mode;
    if (config.time !== undefined) data.aiSummary_time = config.time;
    if (config.intervalHours !== undefined) data.aiSummary_intervalHours = config.intervalHours;
    if (config.range !== undefined) data.aiSummary_range = config.range;
    if (config.lastSummaryTime !== undefined) data.aiSummary_lastSummaryTime = config.lastSummaryTime;
    if (config.provider !== undefined) data.aiSummary_provider = config.provider;
    if (config.endpoint !== undefined) data.aiSummary_endpoint = config.endpoint;
    if (config.model !== undefined) data.aiSummary_model = config.model;
    if (config.temperature !== undefined) data.aiSummary_temperature = config.temperature;
    if (config.maxTokens !== undefined) data.aiSummary_maxTokens = config.maxTokens;
    
    // 加密API Key
    if (config.apiKey !== undefined) {
      data.aiSummary_apiKey = config.apiKey ? btoa(config.apiKey) : '';
    }

    return new Promise((resolve) => {
      chrome.storage.local.set(data, () => {
        resolve();
      });
    });
  }

  /**
   * 设置AI提供商
   */
  async setProvider(providerType, apiKey, config = {}) {
    this.initializeProvider(providerType, apiKey, config);
    await this.saveConfig({ 
      provider: providerType, 
      apiKey,
      endpoint: config.endpoint,
      model: config.model,
      temperature: config.temperature,
      maxTokens: config.maxTokens
    });
  }

  /**
   * 启用/禁用自动整理
   */
  async setEnabled(enabled) {
    this.isEnabled = enabled;
    await this.saveConfig({ enabled });

    if (enabled) {
      this.startScheduledSummary();
    } else {
      this.stopScheduledSummary();
    }
  }

  /**
   * 设置整理模式
   */
  async setMode(mode, config = {}) {
    this.mode = mode;
    const saveConfig = { mode };

    if (mode === 'DAILY' && config.time) {
      this.time = config.time;
      saveConfig.time = config.time;
    } else if (mode === 'INTERVAL' && config.intervalHours) {
      this.intervalHours = config.intervalHours;
      saveConfig.intervalHours = config.intervalHours;
    }

    await this.saveConfig(saveConfig);

    if (this.isEnabled) {
      this.startScheduledSummary();
    }
  }

  /**
   * 设置整理范围
   */
  async setRange(range) {
    this.range = range;
    await this.saveConfig({ range });
  }

  /**
   * 启动定时整理
   */
  startScheduledSummary() {
    this.stopScheduledSummary();

    if (this.mode === 'DAILY') {
      // 每天固定时间整理
      const [hours, minutes] = this.time.split(':').map(Number);
      const now = new Date();
      const scheduledTime = new Date();
      scheduledTime.setHours(hours, minutes, 0, 0);

      // 如果今天的时间已过,设置为明天
      if (scheduledTime <= now) {
        scheduledTime.setDate(scheduledTime.getDate() + 1);
      }

      const delayMinutes = Math.ceil((scheduledTime - now) / (60 * 1000));

      if (chrome.alarms && chrome.alarms.create) {
        chrome.alarms.create('aiSummary', {
          delayInMinutes: delayMinutes,
          periodInMinutes: 24 * 60 // 每24小时重复
        });
        console.log(`AI-Chat-Summary: 定时整理已启动,将在${this.time}执行`);
      } else {
        console.warn('AI-Chat-Summary: chrome.alarms API 不可用,无法启动定时整理');
      }
    } else if (this.mode === 'INTERVAL') {
      // 固定间隔整理
      if (chrome.alarms && chrome.alarms.create) {
        chrome.alarms.create('aiSummary', {
          periodInMinutes: this.intervalHours * 60
        });
        console.log(`AI-Chat-Summary: 定时整理已启动,间隔${this.intervalHours}小时`);
      } else {
        console.warn('AI-Chat-Summary: chrome.alarms API 不可用,无法启动定时整理');
      }
    }
  }

  /**
   * 停止定时整理
   */
  stopScheduledSummary() {
    if (chrome.alarms && chrome.alarms.clear) {
      chrome.alarms.clear('aiSummary');
    }
  }

  /**
   * 检查遗漏的整理任务
   */
  async checkMissedSummaries() {
    if (!this.isEnabled || !this.lastSummaryTime) {
      return;
    }

    const now = new Date();
    const lastSummary = new Date(this.lastSummaryTime);
    const diffHours = (now - lastSummary) / (1000 * 60 * 60);

    // 如果距离上次整理超过了间隔时间,执行补偿整理
    if (this.mode === 'INTERVAL' && diffHours >= this.intervalHours) {
      console.log('AI-Chat-Summary: 检测到遗漏的整理任务,执行补偿整理');
      await this.performSummary();
    } else if (this.mode === 'DAILY' && diffHours >= 24) {
      console.log('AI-Chat-Summary: 检测到遗漏的整理任务,执行补偿整理');
      await this.performSummary();
    }
  }

  /**
   * 执行整理(手动或自动触发)
   */
  async performSummary() {
    console.log('========== AI-Chat-Summary: AI整理开始 ==========');
    
    if (!this.provider) {
      console.error('AI-Chat-Summary: ✗ 未配置AI提供商');
      throw new Error('未配置AI提供商');
    }
    console.log('AI-Chat-Summary: ✓ AI提供商已配置:', this.provider.name);

    if (!this.fileSyncManager || !this.fileSyncManager.directoryHandle) {
      console.error('AI-Chat-Summary: ✗ 文件同步未启用');
      throw new Error('文件同步未启用');
    }
    console.log('AI-Chat-Summary: ✓ 文件同步已启用');
    console.log('AI-Chat-Summary: 根目录名称:', this.fileSyncManager.directoryHandle.name);

    try {
      // 1. 先同步所有对话
      console.log('AI-Chat-Summary: [步骤1/6] 同步所有对话...');
      await this.fileSyncManager.syncAllConversations();
      console.log('AI-Chat-Summary: ✓ 对话同步完成');

      // 2. 检查哪些日期需要生成总结
      console.log('AI-Chat-Summary: [步骤2/6] 检查需要生成总结的日期...');
      const datesToSummarize = await this.getDatesToSummarize();
      
      if (datesToSummarize.length === 0) {
        console.warn('AI-Chat-Summary: ✗ 没有日期需要生成总结');
        console.log('========== AI-Chat-Summary: AI整理结束(无需总结) ==========');
        return { success: true, dates: 0 };
      }
      console.log(`AI-Chat-Summary: ✓ 需要生成总结的日期: ${datesToSummarize.join(', ')}`);

      let totalGenerated = 0;

      // 3. 为每个日期生成总结
      for (const date of datesToSummarize) {
        console.log(`\nAI-Chat-Summary: [处理日期] ${date}`);
        
        // 读取该日期的文件
        console.log('AI-Chat-Summary:   [3/6] 读取文件...');
        const files = await this.readFilesForDate(date);
        
        if (files.length === 0) {
          console.warn(`AI-Chat-Summary:   ⚠️ ${date} 没有文件，跳过`);
          continue;
        }
        
        // 计算统计信息
        const stats = this.calculateStats(files);
        console.log(`AI-Chat-Summary:   ✓ 找到 ${stats.conversationCount} 个对话，${stats.messageCount} 条消息`);

        // 构建Prompt
        console.log('AI-Chat-Summary:   [4/6] 构建AI提示词...');
      const prompt = this.buildSummaryPrompt(files);
        console.log(`AI-Chat-Summary:   ✓ Prompt长度: ${prompt.length} 字符`);

        // 调用AI
        console.log('AI-Chat-Summary:   [5/6] 调用AI生成总结...');
      const summary = await this.provider.call(prompt);
        console.log(`AI-Chat-Summary:   ✓ AI总结生成完成，长度: ${summary.length} 字符`);

        // 保存总结
        console.log('AI-Chat-Summary:   [6/6] 保存总结到文件...');
        await this.saveSummary(date, summary, stats);
        console.log(`AI-Chat-Summary:   ✓ ${date} 总结已保存`);
        
        totalGenerated++;
      }

      // 6. 更新最后整理时间
      this.lastSummaryTime = new Date().toISOString();
      await this.saveConfig({ lastSummaryTime: this.lastSummaryTime });

      console.log(`\n========== AI-Chat-Summary: AI整理完成 (生成了${totalGenerated}个总结) ==========`);

      return { 
        success: true, 
        dates: totalGenerated,
        timestamp: this.lastSummaryTime 
      };
    } catch (error) {
      console.error('========== AI-Chat-Summary: AI整理失败 ==========');
      console.error('AI-Chat-Summary: 错误信息:', error.message);
      console.error('AI-Chat-Summary: 错误堆栈:', error.stack);
      throw error;
    }
  }

  /**
   * 获取需要生成总结的日期列表
   */
  async getDatesToSummarize() {
    const dates = [];
    
    try {
      const dailyDir = await this.fileSyncManager.directoryHandle.getDirectoryHandle('每日对话');
      const summaryDir = await this.fileSyncManager.directoryHandle.getDirectoryHandle('每日总结', { create: true });
      
      // 获取所有有对话的日期
      for await (const entry of dailyDir.values()) {
        if (entry.kind === 'directory') {
          const date = entry.name;
          
          // 统计该日期的对话数和消息数
          const stats = await this.getDateStats(dailyDir, date);
          
          if (stats.conversationCount === 0) {
            console.log(`AI-Chat-Summary: ${date} 没有对话，跳过`);
            continue;
          }
          
          // 检查是否已有总结
          let needsUpdate = false;
          try {
            // 查找该日期的总结文件
            const expectedFilename = `${date}_工作总结_${stats.conversationCount}个对话_${stats.messageCount}条消息.md`;
            
            // 检查文件是否存在
            try {
              await summaryDir.getFileHandle(expectedFilename);
              console.log(`AI-Chat-Summary: ${date} 已有最新总结，跳过`);
              needsUpdate = false;
            } catch {
              // 文件不存在，或者统计信息不匹配
              needsUpdate = true;
              
              // 删除旧的总结文件
              for await (const file of summaryDir.values()) {
                if (file.kind === 'file' && file.name.startsWith(`${date}_工作总结`)) {
                  try {
                    await summaryDir.removeEntry(file.name);
                    console.log(`AI-Chat-Summary: 删除旧总结文件: ${file.name}`);
                  } catch (error) {
                    console.warn(`AI-Chat-Summary: 无法删除旧文件 ${file.name}:`, error.message);
                  }
                }
              }
            }
          } catch (error) {
            console.warn(`AI-Chat-Summary: 检查总结文件时出错: ${error.message}`);
            needsUpdate = true;
          }
          
          if (needsUpdate) {
            dates.push(date);
            console.log(`AI-Chat-Summary: ${date} 需要生成总结 (${stats.conversationCount}个对话, ${stats.messageCount}条消息)`);
          }
        }
      }
    } catch (error) {
      console.error('AI-Chat-Summary: 获取需要总结的日期失败:', error);
    }
    
    return dates.sort();
  }

  /**
   * 获取指定日期的统计信息
   */
  async getDateStats(dailyDir, date) {
    let conversationCount = 0;
    let messageCount = 0;
    
    try {
      const dateDir = await dailyDir.getDirectoryHandle(date);
      
      // 遍历所有平台目录
      for await (const platformEntry of dateDir.values()) {
        if (platformEntry.kind === 'directory') {
          const platformDir = await dateDir.getDirectoryHandle(platformEntry.name);
          
          // 统计该平台下的文件
          for await (const fileEntry of platformDir.values()) {
            if (fileEntry.kind === 'file' && fileEntry.name.endsWith('.md')) {
              conversationCount++;
              
              // 从文件名提取消息数量 {标题}_第X天_Y条消息.md
              const match = fileEntry.name.match(/_(\d+)条消息\.md$/);
              if (match) {
                messageCount += parseInt(match[1]);
              }
            }
          }
        }
      }
    } catch (error) {
      console.error(`AI-Chat-Summary: 获取${date}统计信息失败:`, error);
    }
    
    return { conversationCount, messageCount };
  }

  /**
   * 读取指定日期的所有文件
   */
  async readFilesForDate(date) {
    const files = [];
    
    try {
      const dailyDir = await this.fileSyncManager.directoryHandle.getDirectoryHandle('每日对话');
      const dateDir = await dailyDir.getDirectoryHandle(date);
      
      // 遍历所有平台目录
      for await (const platformEntry of dateDir.values()) {
        if (platformEntry.kind === 'directory') {
          const platformDir = await dateDir.getDirectoryHandle(platformEntry.name);
          
          // 读取该平台下的所有文件
          for await (const fileEntry of platformDir.values()) {
            if (fileEntry.kind === 'file' && fileEntry.name.endsWith('.md')) {
              const file = await fileEntry.getFile();
              const content = await file.text();
              files.push({
                date,
                platform: platformEntry.name,
                name: fileEntry.name,
                content
              });
            }
          }
        }
      }
    } catch (error) {
      console.error(`AI-Chat-Summary: 读取${date}文件失败:`, error);
    }
    
    return files;
  }

  /**
   * 计算文件统计信息
   */
  calculateStats(files) {
    const conversationCount = files.length;
    let messageCount = 0;
    
    files.forEach(file => {
      // 从文件名提取消息数量
      const match = file.name.match(/_(\d+)条消息\.md$/);
      if (match) {
        messageCount += parseInt(match[1]);
      }
    });
    
    return { conversationCount, messageCount };
  }

  /**
   * 读取需要整理的文件（旧方法，保留兼容）
   */
  async readFilesToSummarize() {
    console.log('---------- 读取文件详细过程 ----------');
    const files = [];
    const dates = this.getDateRange();
    
    console.log(`AI-Chat-Summary: 📅 需要查找的日期范围:`, dates);
    console.log(`AI-Chat-Summary: 📂 根目录句柄名称: "${this.fileSyncManager.directoryHandle?.name}"`);

    // 先列出"每日对话"目录下的所有子目录
    try {
      const dailyDir = await this.fileSyncManager.directoryHandle.getDirectoryHandle('每日对话');
      console.log('AI-Chat-Summary: ✓ "每日对话"目录存在');
      console.log('AI-Chat-Summary: 📋 列出"每日对话"目录下所有日期子目录:');
      
      const allDates = [];
      let subDirCount = 0;
      let fileCountInDirs = {};
      
      for await (const entry of dailyDir.values()) {
        if (entry.kind === 'directory') {
          allDates.push(entry.name);
          subDirCount++;
          
          // 统计每个日期目录下所有平台的文件数
          try {
            const dateDir = await dailyDir.getDirectoryHandle(entry.name);
            let count = 0;
            for await (const platformEntry of dateDir.values()) {
              if (platformEntry.kind === 'directory') {
                const platformDir = await dateDir.getDirectoryHandle(platformEntry.name);
                for await (const file of platformDir.values()) {
              if (file.kind === 'file' && file.name.endsWith('.md')) {
                count++;
                  }
                }
              }
            }
            fileCountInDirs[entry.name] = count;
            console.log(`  📁 ${entry.name}/ (${count}个.md文件)`);
          } catch (e) {
            console.log(`  📁 ${entry.name}/ (无法统计)`);
          }
        }
      }
      
      console.log(`AI-Chat-Summary: 共找到 ${subDirCount} 个日期子目录: [${allDates.join(', ')}]`);
      
      // 对比需要查找的日期和实际存在的日期
      console.log('\nAI-Chat-Summary: 🔍 日期匹配检查:');
      dates.forEach(date => {
        if (allDates.includes(date)) {
          console.log(`  ✓ ${date} - 存在 (${fileCountInDirs[date] || 0}个文件)`);
        } else {
          console.log(`  ✗ ${date} - 不存在`);
        }
      });
      
      // 如果需要的日期都不存在，给出建议
      const hasMatch = dates.some(date => allDates.includes(date));
      if (!hasMatch && allDates.length > 0) {
        console.warn(`\nAI-Chat-Summary: ⚠️ 警告: 需要的日期都不存在！`);
        console.warn(`AI-Chat-Summary: 💡 建议: 将整理范围改为"最近3天"，或者在以下日期中选择:`);
        allDates.forEach(date => {
          console.warn(`  - ${date} (${fileCountInDirs[date]}个文件)`);
        });
      }
      
    } catch (error) {
      console.error('AI-Chat-Summary: ✗ 无法访问"每日对话"目录', error.message);
      console.error('AI-Chat-Summary: 错误详情:', error);
    }

    console.log('\nAI-Chat-Summary: 🔄 开始逐日期读取文件...');
    
    // 重新获取"每日对话"目录句柄供后续使用
    let dailyDirHandle;
    try {
      dailyDirHandle = await this.fileSyncManager.directoryHandle.getDirectoryHandle('每日对话');
    } catch (error) {
      console.error('AI-Chat-Summary: ✗ 无法获取"每日对话"目录句柄', error.message);
      console.log('---------- 读取文件过程结束 ----------\n');
      return files;
    }
    
    for (const date of dates) {
      try {
        console.log(`\nAI-Chat-Summary: 📂 尝试访问: 每日对话/${date}`);
        const dateDir = await dailyDirHandle.getDirectoryHandle(date);
        
        console.log(`AI-Chat-Summary:   ✓ 日期目录存在，开始遍历平台目录`);
        let fileCount = 0;
        
        // 遍历该日期下的所有平台目录
        for await (const platformEntry of dateDir.values()) {
          if (platformEntry.kind === 'directory') {
            try {
              const platformDir = await dateDir.getDirectoryHandle(platformEntry.name);
              console.log(`AI-Chat-Summary:     📂 平台: ${platformEntry.name}`);
              
              // 读取该平台下的所有文件
              for await (const fileEntry of platformDir.values()) {
                if (fileEntry.kind === 'file' && fileEntry.name.endsWith('.md')) {
                  console.log(`AI-Chat-Summary:       📄 读取: ${fileEntry.name}`);
                  const file = await fileEntry.getFile();
            const content = await file.text();
                  console.log(`AI-Chat-Summary:         大小: ${content.length} 字符`);
            files.push({
              date,
                    platform: platformEntry.name,
                    name: fileEntry.name,
              content
            });
            fileCount++;
                }
              }
            } catch (error) {
              console.warn(`AI-Chat-Summary:     ⚠️ 无法访问平台目录: ${platformEntry.name}`);
            }
          }
        }
        
        if (fileCount === 0) {
          console.warn(`AI-Chat-Summary:   ⚠️ 目录为空，没有.md文件`);
        } else {
          console.log(`AI-Chat-Summary:   ✓ 从 ${date} 读取了 ${fileCount} 个文件`);
        }
      } catch (error) {
        console.log(`AI-Chat-Summary:   ✗ 目录不存在或无法访问: 每日对话/${date}`);
        console.log(`AI-Chat-Summary:     原因: ${error.message}`);
      }
    }

    console.log(`\nAI-Chat-Summary: 📊 文件读取总结:`);
    console.log(`  - 需要查找的日期: ${dates.length}个`);
    console.log(`  - 成功读取的文件: ${files.length}个`);
    if (files.length > 0) {
      files.forEach(f => {
        console.log(`    ✓ ${f.date}/${f.name} (${f.content.length}字符)`);
      });
    }
    console.log('---------- 读取文件过程结束 ----------\n');
    
    return files;
  }

  /**
   * 获取日期范围
   */
  getDateRange() {
    const dates = [];
    const today = new Date();
    
    console.log(`AI-Chat-Summary: 计算日期范围 - 当前设置: ${this.range}`);
    console.log(`AI-Chat-Summary: 当前系统时间: ${today.toISOString()}`);
    console.log(`AI-Chat-Summary: 当前本地时间: ${today.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`);

    if (this.range === 'TODAY') {
      const formatted = this.formatDate(today);
      dates.push(formatted);
      console.log(`AI-Chat-Summary: 范围=今天, 计算结果: [${formatted}]`);
    } else if (this.range === 'RECENT_3_DAYS') {
      for (let i = 0; i < 3; i++) {
        const date = new Date(today);
        date.setDate(date.getDate() - i);
        const formatted = this.formatDate(date);
        dates.push(formatted);
        console.log(`AI-Chat-Summary:   ${i === 0 ? '今天' : i === 1 ? '昨天' : '前天'}: ${formatted}`);
      }
      console.log(`AI-Chat-Summary: 范围=最近3天, 计算结果: [${dates.join(', ')}]`);
    }

    return dates;
  }

  /**
   * 格式化日期
   */
  formatDate(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  /**
   * 构建总结Prompt
   */
  buildSummaryPrompt(files) {
    let prompt = '请帮我总结以下AI对话记录，生成一份结构化的工作总结。\n\n';
    prompt += '【输出格式要求】\n';
    prompt += '请严格按照以下Markdown结构输出（不要输出其他内容）：\n\n';
    prompt += '## 📋 今日概览\n';
    prompt += '[用1-2句话概括今天的主要工作内容和成果]\n\n';
    prompt += '## ✅ 主要完成事项\n';
    prompt += '[列出今天完成的主要任务，每项一行，使用 "- " 开头]\n\n';
    prompt += '## 💡 重要发现与收获\n';
    prompt += '[记录今天学到的新知识、解决的难题、获得的见解等]\n\n';
    prompt += '## ❓ 遇到的问题\n';
    prompt += '[记录遇到的问题或困难，如果已解决说明解决方案，未解决说明当前进展]\n\n';
    prompt += '## 📊 对话主题分布\n';
    prompt += '[按主题分类统计对话内容，如：技术问题X个、学习Y个、工作Z个等]\n\n';
    prompt += '---\n\n';
    prompt += '【整理要求】\n';
    prompt += '1. 提取关键信息，去除寒暄和无关内容\n';
    prompt += '2. 相同主题的对话合并整理\n';
    prompt += '3. 突出实际价值和可操作性\n';
    prompt += '4. 每个部分都要有实质内容，如果某部分没有内容则写"无"\n';
    prompt += '5. 总字数控制在800-1200字\n\n';
    prompt += '---\n\n';
    prompt += '【对话记录】\n\n';

    files.forEach((file, index) => {
      prompt += `### 对话 ${index + 1}: ${file.name}\n\n`;
      // 只取前2000字,避免超出token限制
      const content = file.content.substring(0, 2000);
      prompt += content;
      prompt += '\n\n---\n\n';
    });

    return prompt;
  }

  /**
   * 保存总结
   */
  async saveSummary(date, summary, stats) {
    console.log('---------- 保存总结详细过程 ----------');
    const filename = `${date}_工作总结_${stats.conversationCount}个对话_${stats.messageCount}条消息.md`;
    const path = `每日总结/${filename}`;
    
    console.log(`AI-Chat-Summary: 📝 准备保存总结`);
    console.log(`AI-Chat-Summary:   日期: ${date}`);
    console.log(`AI-Chat-Summary:   对话数: ${stats.conversationCount}个`);
    console.log(`AI-Chat-Summary:   消息数: ${stats.messageCount}条`);
    console.log(`AI-Chat-Summary:   文件名: ${filename}`);
    console.log(`AI-Chat-Summary:   完整路径: ${path}`);

    // 添加元数据和工作总结标题
    let content = `# 📅 ${date} 工作总结\n\n`;
    
    // 基本统计信息
    content += `**📊 数据统计**\n\n`;
    content += `- 对话数量：${stats.conversationCount} 个\n`;
    content += `- 消息数量：${stats.messageCount} 条\n`;
    content += `- 生成时间：${new Date().toLocaleString('zh-CN')}\n\n`;
    content += `---\n\n`;
    
    // AI生成的内容
    content += summary;
    
    console.log(`AI-Chat-Summary:   内容长度: ${content.length} 字符`);
    console.log(`AI-Chat-Summary: 🔄 开始写入文件...`);

    try {
      await this.fileSyncManager.writeFile(path, content);
      console.log(`AI-Chat-Summary: ✓ 总结已成功保存到 ${path}`);
      console.log('---------- 保存总结过程结束 ----------');
    } catch (error) {
      console.error(`AI-Chat-Summary: ✗ 保存总结失败`);
      console.error(`AI-Chat-Summary:   错误: ${error.message}`);
      console.error(`AI-Chat-Summary:   错误名称: ${error.name}`);
      console.error(`AI-Chat-Summary:   完整错误:`, error);
      console.log('---------- 保存总结过程结束(失败) ----------');
      throw error;
    }
  }

  /**
   * 流式整理(实时显示)
   */
  async *performSummaryStream() {
    if (!this.provider) {
      throw new Error('未配置AI提供商');
    }

    if (!this.fileSyncManager || !this.fileSyncManager.directoryHandle) {
      throw new Error('文件同步未启用');
    }

    try {
      // 1. 同步所有对话
      await this.fileSyncManager.syncAllConversations();

      // 2. 获取需要生成总结的日期
      const datesToSummarize = await this.getDatesToSummarize();

      if (datesToSummarize.length === 0) {
        throw new Error('没有日期需要整理');
      }

      let totalGenerated = 0;

      // 3. 为每个日期生成总结
      for (const date of datesToSummarize) {
        yield { type: 'date', date };
        
        // 读取文件
        const files = await this.readFilesForDate(date);
        const stats = this.calculateStats(files);
        
        yield { type: 'stats', stats };
        
        // 构建Prompt
      const prompt = this.buildSummaryPrompt(files);

        // 流式调用AI
      let fullSummary = '';
      for await (const chunk of this.provider.callStream(prompt)) {
        fullSummary += chunk;
        yield { type: 'chunk', content: chunk };
      }

        // 保存总结
        await this.saveSummary(date, fullSummary, stats);
        totalGenerated++;

        yield { type: 'saved', date, stats };
      }

      // 更新时间
      this.lastSummaryTime = new Date().toISOString();
      await this.saveConfig({ lastSummaryTime: this.lastSummaryTime });

      yield { type: 'done', dates: totalGenerated };
    } catch (error) {
      yield { type: 'error', error: error.message };
      throw error;
    }
  }

  /**
   * 估算成本
   */
  async estimateSummaryCost() {
    if (!this.provider) {
      return { error: '未配置AI提供商' };
    }

    try {
      const files = await this.readFilesToSummarize();
      const prompt = this.buildSummaryPrompt(files);
      
      const inputTokens = this.provider.estimateTokens(prompt);
      const outputTokens = 1000; // 假设输出1000 tokens
      const cost = this.provider.estimateCost(inputTokens, outputTokens);

      return {
        files: files.length,
        inputTokens,
        outputTokens,
        cost,
        currency: this.providerType === 'deepseek' ? 'CNY' : 'USD'
      };
    } catch (error) {
      return { error: error.message };
    }
  }

  /**
   * 获取状态信息
   */
  getStatus() {
    return {
      isEnabled: this.isEnabled,
      hasProvider: !!this.provider,
      providerType: this.providerType,
      mode: this.mode,
      time: this.time,
      intervalHours: this.intervalHours,
      range: this.range,
      lastSummaryTime: this.lastSummaryTime,
      endpoint: this.endpoint,
      model: this.model,
      temperature: this.temperature,
      maxTokens: this.maxTokens,
      hasApiKey: !!this.apiKey, // 标识是否已保存API Key
      availableModels: this.provider?.availableModels || []
    };
  }
}

// 导出
if (typeof window !== 'undefined') {
  window.AISummaryManager = AISummaryManager;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AISummaryManager;
}


