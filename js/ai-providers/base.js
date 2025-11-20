/**
 * AI服务提供商基类
 * 定义统一的接口
 */

class AIProviderBase {
  constructor(apiKey, config = {}) {
    this.apiKey = apiKey;
    this.name = 'Base Provider';
    this.endpoint = config.endpoint || '';
    this.model = config.model || '';
    this.temperature = config.temperature || 0.7;
    this.maxTokens = config.maxTokens || 2000;
  }

  /**
   * 验证API Key
   */
  validateApiKey() {
    return !!this.apiKey && this.apiKey.length > 0;
  }

  /**
   * 调用AI API
   * @param {string} prompt - 提示词
   * @param {object} options - 额外选项
   * @returns {Promise<string>} - AI响应
   */
  async call(prompt, options = {}) {
    throw new Error('子类必须实现call方法');
  }

  /**
   * 流式调用AI API
   */
  async *callStream(prompt, options = {}) {
    throw new Error('子类必须实现callStream方法');
  }

  /**
   * 估算token消耗
   */
  estimateTokens(text) {
    // 简单估算:中文按字符数,英文按单词数的1.3倍
    const chineseChars = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const englishWords = (text.match(/[a-zA-Z]+/g) || []).length;
    return chineseChars + Math.ceil(englishWords * 1.3);
  }

  /**
   * 估算成本
   */
  estimateCost(inputTokens, outputTokens) {
    return 0;
  }

  /**
   * 构建请求体
   */
  buildRequestBody(prompt, options = {}) {
    return {
      model: this.model,
      messages: [
        {
          role: 'user',
          content: prompt
        }
      ],
      temperature: options.temperature || 0.7,
      max_tokens: options.max_tokens || 2000
    };
  }

  /**
   * 发送请求
   */
  async sendRequest(body, stream = false) {
    if (!this.validateApiKey()) {
      throw new Error('API Key无效');
    }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({ ...body, stream })
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`API请求失败: ${response.status} - ${error}`);
    }

    return response;
  }

  /**
   * 解析响应
   */
  parseResponse(data) {
    if (data.choices && data.choices.length > 0) {
      return data.choices[0].message?.content || '';
    }
    return '';
  }

  /**
   * 解析流式响应
   */
  parseStreamChunk(chunk) {
    try {
      const data = JSON.parse(chunk);
      if (data.choices && data.choices.length > 0) {
        return data.choices[0].delta?.content || '';
      }
    } catch (error) {
      return '';
    }
    return '';
  }

  /**
   * 测试连接
   * @returns {Promise<{success: boolean, message: string, model?: string}>}
   */
  async testConnection() {
    if (!this.validateApiKey()) {
      return { success: false, message: 'API Key无效或为空' };
    }

    try {
      // 发送一个简单的测试请求
      const testPrompt = 'Hello';
      const body = this.buildRequestBody(testPrompt, { max_tokens: 10 });
      const response = await this.sendRequest(body, false);
      const data = await response.json();
      
      // 检查响应是否有效
      const content = this.parseResponse(data);
      if (content || content === '') {
        return { 
          success: true, 
          message: '连接成功',
          model: this.model 
        };
      } else {
        return { success: false, message: '响应格式异常' };
      }
    } catch (error) {
      return { 
        success: false, 
        message: error.message || '连接失败' 
      };
    }
  }
}

// 导出
if (typeof window !== 'undefined') {
  window.AIProviderBase = AIProviderBase;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AIProviderBase;
}

